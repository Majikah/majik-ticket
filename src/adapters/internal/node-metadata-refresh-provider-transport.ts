import { lookup as dnsLookup } from "node:dns/promises";
import { BlockList, isIP } from "node:net";
import { Agent, request as httpsRequest, type RequestOptions } from "node:https";
import type { TLSSocket } from "node:tls";
import type {
  MetadataRefreshHttpResponse,
  MetadataRefreshProvider,
} from "../../core/services/metadata-refresh.js";

const MAX_METADATA_REFRESH_RESPONSE_BYTES = 25 * 1024 * 1024;
const MAX_METADATA_TIMEOUT_MS = 30_000;
const MAX_METADATA_URL_LENGTH = 2_048;
const MAX_METADATA_HEADER_BYTES = 8_192;
const EMPTY_PROXY_ENV = Object.freeze(Object.create(null) as NodeJS.ProcessEnv);

const deniedIpv4 = new BlockList();
for (const [subnet, prefix] of [
  ["0.0.0.0", 8],
  ["10.0.0.0", 8],
  ["100.64.0.0", 10],
  ["127.0.0.0", 8],
  ["169.254.0.0", 16],
  ["172.16.0.0", 12],
  ["192.0.0.0", 24],
  ["192.0.2.0", 24],
  ["192.31.196.0", 24],
  ["192.52.193.0", 24],
  ["192.88.99.0", 24],
  ["192.175.48.0", 24],
  ["192.168.0.0", 16],
  ["198.18.0.0", 15],
  ["198.51.100.0", 24],
  ["203.0.113.0", 24],
  ["224.0.0.0", 4],
  ["240.0.0.0", 4],
] as const) {
  deniedIpv4.addSubnet(subnet, prefix, "ipv4");
}

const globalIpv6 = new BlockList();
globalIpv6.addSubnet("2000::", 3, "ipv6");

const deniedIpv6 = new BlockList();
for (const [subnet, prefix] of [
  ["2001::", 23],       // IETF protocol assignments and transition mechanisms.
  ["2001:db8::", 32],   // Documentation prefix.
  ["2002::", 16],       // Deprecated 6to4 transition prefix.
  ["3fff::", 20],       // Documentation prefix.
] as const) {
  deniedIpv6.addSubnet(subnet, prefix, "ipv6");
}

/**
 * Conservative global-unicast filter for a DNS answer or connected peer.
 *
 * IPv6 is allow-listed to 2000::/3 and then excludes special-purpose ranges.
 * IPv4 blocks private, shared, loopback, link-local, documentation,
 * benchmarking, multicast, and reserved ranges.
 */
export function isPublicMetadataAddress(address: string): boolean {
  const family = isIP(address);
  if (family === 4) return !deniedIpv4.check(address, "ipv4");
  if (family === 6) {
    return globalIpv6.check(address, "ipv6") && !deniedIpv6.check(address, "ipv6");
  }
  return false;
}

function abortError(signal: AbortSignal): Error {
  return signal.reason instanceof Error
    ? signal.reason
    : new Error("Metadata refresh request was aborted.");
}

function waitForSignal<T>(promise: Promise<T>, signal: AbortSignal): Promise<T> {
  if (signal.aborted) return Promise.reject(abortError(signal));
  return new Promise<T>((resolve, reject) => {
    const onAbort = () => {
      signal.removeEventListener("abort", onAbort);
      reject(abortError(signal));
    };
    signal.addEventListener("abort", onAbort, { once: true });
    promise.then(
      (value) => {
        signal.removeEventListener("abort", onAbort);
        resolve(value);
      },
      (error: unknown) => {
        signal.removeEventListener("abort", onAbort);
        reject(error);
      },
    );
  });
}

function assertSafeRequest(url: URL, timeoutMs: number, maxResponseBytes: number): void {
  if (
    url.protocol !== "https:" ||
    url.search.length > 0 ||
    url.username.length > 0 ||
    url.password.length > 0 ||
    url.hash.length > 0 ||
    url.port.length > 0 ||
    url.href.length > MAX_METADATA_URL_LENGTH ||
    !url.hostname
  ) {
    throw new TypeError("Metadata refresh requires a bounded HTTPS URL on port 443 without credentials or fragments.");
  }
  if (!Number.isSafeInteger(timeoutMs) || timeoutMs < 1 || timeoutMs > MAX_METADATA_TIMEOUT_MS) {
    throw new RangeError("Metadata refresh timeout is outside the supported bound.");
  }
  if (
    !Number.isSafeInteger(maxResponseBytes) ||
    maxResponseBytes < 1 ||
    maxResponseBytes > MAX_METADATA_REFRESH_RESPONSE_BYTES
  ) {
    throw new RangeError("Metadata refresh response size is outside the supported bound.");
  }
}

async function resolvePinnedAddress(
  hostnameInput: string,
  signal: AbortSignal,
  dependencies: NodeMetadataRefreshTransportDependencies,
): Promise<{ readonly address: string; readonly family: 4 | 6 }> {
  if (signal.aborted) throw abortError(signal);
  const hostname = hostnameInput.startsWith("[") && hostnameInput.endsWith("]")
    ? hostnameInput.slice(1, -1)
    : hostnameInput;
  const literalFamily = isIP(hostname);

  let answers: readonly { address: string; family: number }[];
  if (literalFamily !== 0) {
    answers = [{ address: hostname, family: literalFamily }];
  } else {
    // Resolve all answers once. A mixed public/private answer set is rejected
    // in full instead of selecting only the apparently safe answer.
    answers = await waitForSignal(dependencies.lookupAll(hostname), signal);
  }

  if (signal.aborted) throw abortError(signal);
  if (answers.length === 0) throw new Error("Metadata host did not resolve to an address.");
  if (answers.some((answer) => !dependencies.isPublicAddress(answer.address))) {
    throw new Error("Metadata host resolved to a non-public or reserved IP address.");
  }

  const selected = answers[0]!;
  if (selected.family !== 4 && selected.family !== 6) {
    throw new Error("Metadata host resolved to an unsupported address family.");
  }
  return Object.freeze({
    address: selected.address,
    family: selected.family,
  });
}

function normalizePeerAddress(address: string): string {
  return address.toLowerCase().split("%", 1)[0]!;
}

/**
 * Node.js HTTPS metadata transport with DNS pinning and no caller-configurable
 * request method, headers, agent, proxy, redirect policy, or TLS overrides.
 *
 * Every request is a direct HTTPS GET to port 443. All DNS answers are checked
 * before connecting; the selected public address is pinned through Node's
 * lookup callback and the connected peer is checked again after TLS.
 */
type MetadataDnsAnswer = {
  readonly address: string;
  readonly family: number;
};

interface NodeMetadataRefreshTransportDependencies {
  readonly lookupAll: (hostname: string) => Promise<readonly MetadataDnsAnswer[]>;
  readonly isPublicAddress: (address: string) => boolean;
  readonly port: number;
  readonly ca?: Buffer;
  readonly getPeerAddress: (socket: TLSSocket) => string | undefined;
}

const PRODUCTION_TRANSPORT_DEPENDENCIES: NodeMetadataRefreshTransportDependencies = Object.freeze({
  lookupAll: async (hostname: string): Promise<readonly MetadataDnsAnswer[]> =>
    dnsLookup(hostname, { all: true, verbatim: true }),
  isPublicAddress: isPublicMetadataAddress,
  port: 443,
  getPeerAddress: (socket: TLSSocket) => socket.remoteAddress,
});

export class NodeMetadataRefreshProviderTransport implements MetadataRefreshProvider {
  private readonly dependencies: NodeMetadataRefreshTransportDependencies;

  constructor(dependencies: NodeMetadataRefreshTransportDependencies = PRODUCTION_TRANSPORT_DEPENDENCIES) {
    this.dependencies = Object.freeze({
      ...dependencies,
      ...(dependencies.ca === undefined ? {} : { ca: Buffer.from(dependencies.ca) }),
    });
    Object.freeze(this);
  }

  async fetchOne(
    url: URL,
    options: {
      readonly method: "GET";
      readonly redirect: "manual";
      readonly timeoutMs: number;
      readonly maxResponseBytes: number;
      readonly signal: AbortSignal;
    },
  ): Promise<MetadataRefreshHttpResponse> {
    if (!(url instanceof URL)) throw new TypeError("Metadata refresh URL must be a URL instance.");
    if (!options || options.method !== "GET" || options.redirect !== "manual" || !(options.signal instanceof AbortSignal)) {
      throw new TypeError("Metadata refresh transport requires GET-only requests, manual redirects, and a valid AbortSignal.");
    }

    // Snapshot mutable inputs before DNS resolution. The original hostname is
    // retained for TLS SNI and certificate verification; only the socket IP is pinned.
    const requestUrl = new URL(url.href);
    const signal = options.signal;
    const timeoutMs = options.timeoutMs;
    const maxResponseBytes = options.maxResponseBytes;
    assertSafeRequest(requestUrl, timeoutMs, maxResponseBytes);
    if (signal.aborted) throw abortError(signal);

    const controller = new AbortController();
    const abortFromCaller = () => controller.abort(signal.reason);
    signal.addEventListener("abort", abortFromCaller, { once: true });
    const requestSignal = controller.signal;
    const deadline = setTimeout(
      () => controller.abort(new Error("Metadata refresh overall deadline exceeded.")),
      timeoutMs,
    );

    try {
      const pinned = await resolvePinnedAddress(requestUrl.hostname, requestSignal, this.dependencies);
      if (requestSignal.aborted) throw abortError(requestSignal);

      const hostname = requestUrl.hostname.startsWith("[") && requestUrl.hostname.endsWith("]")
        ? requestUrl.hostname.slice(1, -1)
        : requestUrl.hostname;

      // The socket callback never performs a second DNS lookup. It supports
      // both Node lookup callback shapes (single result and all: true).
      const pinnedLookup: NonNullable<RequestOptions["lookup"]> = (
        _host,
        lookupOptions,
        callback,
      ) => {
        if (lookupOptions.all) {
          callback(null, [{ address: pinned.address, family: pinned.family }]);
        } else {
          callback(null, pinned.address, pinned.family);
        }
      };

      // An empty proxy environment prevents newer Node agents from inheriting
      // HTTP(S)_PROXY/NO_PROXY settings from the parent process.
      const agent = new Agent({
        keepAlive: false,
        maxSockets: 1,
        maxFreeSockets: 0,
        proxyEnv: EMPTY_PROXY_ENV,
        ...(this.dependencies.ca === undefined ? {} : { ca: this.dependencies.ca }),
      });

      try {
        return await new Promise<MetadataRefreshHttpResponse>((resolve, reject) => {
          let settled = false;
          let request: ReturnType<typeof httpsRequest> | undefined;

          const onAbort = (): void => {
            request?.destroy(abortError(requestSignal));
          };

          const finish = (error?: Error, response?: MetadataRefreshHttpResponse): void => {
            if (settled) return;
            settled = true;
            requestSignal.removeEventListener("abort", onAbort);
            agent.destroy();
            if (error) reject(error);
            else resolve(Object.freeze(response!));
          };

          const requestOptions: RequestOptions = Object.freeze({
            port: this.dependencies.port,
            method: "GET",
            agent,
            lookup: pinnedLookup,
            family: pinned.family,
            rejectUnauthorized: true,
            minVersion: "TLSv1.2",
            ALPNProtocols: ["http/1.1"],
            maxHeaderSize: MAX_METADATA_HEADER_BYTES,
            headers: Object.freeze({
              accept: "application/json",
              "accept-encoding": "identity",
              connection: "close",
            }),
            ...(isIP(hostname) === 0 ? { servername: hostname } : {}),
          });

          try {
            request = httpsRequest(requestUrl, requestOptions, (incoming) => {
              const socket = incoming.socket as TLSSocket;
              const peer = this.dependencies.getPeerAddress(socket);
              if (
                socket.authorized !== true ||
                typeof peer !== "string" ||
                normalizePeerAddress(peer) !== normalizePeerAddress(pinned.address) ||
                !this.dependencies.isPublicAddress(peer)
              ) {
                incoming.destroy();
                finish(new Error("HTTPS peer identity or pinned address verification failed."));
                return;
              }

              const status = incoming.statusCode ?? 0;
              const contentTypeHeader = incoming.headers["content-type"];
              const locationHeader = incoming.headers.location;

              if (status !== 200) {
                const location = typeof locationHeader === "string" ? locationHeader : undefined;
                // Never consume an unbounded redirect/error body and never follow it.
                incoming.destroy();
                finish(undefined, {
                  status,
                  ...(typeof contentTypeHeader === "string" ? { contentType: contentTypeHeader } : {}),
                  ...(location !== undefined ? { location } : {}),
                });
                return;
              }

              const contentEncoding = incoming.headers["content-encoding"];
              if (contentEncoding !== undefined && contentEncoding.toLowerCase() !== "identity") {
                incoming.destroy();
                finish(new Error("Compressed metadata responses are not accepted."));
                return;
              }

              const contentLengthHeader = incoming.headers["content-length"];
              if (contentLengthHeader !== undefined) {
                if (!/^\d+$/.test(contentLengthHeader) || Number(contentLengthHeader) > maxResponseBytes) {
                  incoming.destroy();
                  finish(new Error("Metadata response exceeds the configured response-size limit."));
                  return;
                }
              }

              const chunks: Buffer[] = [];
              let totalBytes = 0;
              incoming.on("data", (chunk: Buffer | Uint8Array) => {
                const bytes = Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk);
                totalBytes += bytes.byteLength;
                if (totalBytes > maxResponseBytes) {
                  const sizeLimitError = new Error(
                    "Metadata response exceeds the configured response-size limit.",
                  );
                  // Settle with the specific limit violation before destroying the
                  // stream. Readable.destroy() can synchronously emit "aborted";
                  // that generic event must not mask the actual failure reason.
                  finish(sizeLimitError);
                  incoming.destroy(sizeLimitError);
                  request?.destroy(sizeLimitError);
                  return;
                }
                chunks.push(bytes);
              });
              incoming.once("aborted", () => finish(new Error("Metadata response was aborted.")));
              incoming.once("error", (error) => finish(error));
              incoming.once("end", () => {
                if (settled) return;
                const body = Uint8Array.from(Buffer.concat(chunks, totalBytes));
                finish(undefined, {
                  status,
                  ...(typeof contentTypeHeader === "string" ? { contentType: contentTypeHeader } : {}),
                  body,
                });
              });
            });

            request.once("error", (error) => finish(error));
            request.setTimeout(timeoutMs, () => {
              request?.destroy(new Error("Metadata HTTPS request timed out."));
            });
            requestSignal.addEventListener("abort", onAbort, { once: true });
            if (requestSignal.aborted) {
              onAbort();
              return;
            }

            // No body, cookie, credential, custom header, or alternate method.
            request.end();
          } catch (error) {
            agent.destroy();
            reject(error instanceof Error ? error : new Error("Metadata HTTPS request failed."));
          }
        });
      } finally {
        agent.destroy();
      }
    } finally {
      clearTimeout(deadline);
      signal.removeEventListener("abort", abortFromCaller);
    }
  }
}

/**
 * Internal-only seam used by the local live-HTTPS integration suite.
 *
 * This helper is deliberately absent from every public adapter barrel and
 * package export. Production construction always uses fixed dependencies.
 */
export function createNodeMetadataRefreshProviderForTesting(options: {
  readonly lookupAll: (hostname: string) => Promise<readonly MetadataDnsAnswer[]>;
  readonly isPublicAddress: (address: string) => boolean;
  readonly ca: Buffer;
  readonly port: number;
  readonly getPeerAddress?: (socket: TLSSocket) => string | undefined;
}): MetadataRefreshProvider {
  if (!Number.isSafeInteger(options.port) || options.port < 1 || options.port > 65_535) {
    throw new RangeError("The integration transport port must be a valid TCP port.");
  }
  return new NodeMetadataRefreshProviderTransport({
    lookupAll: options.lookupAll,
    isPublicAddress: options.isPublicAddress,
    ca: options.ca,
    port: options.port,
    getPeerAddress: options.getPeerAddress ?? ((socket) => socket.remoteAddress),
  });
}

Object.freeze(NodeMetadataRefreshProviderTransport.prototype);
Object.freeze(NodeMetadataRefreshProviderTransport);
