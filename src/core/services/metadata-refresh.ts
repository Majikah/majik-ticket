import type { TicketMetadata } from "../domain/metadata.js";
import type { TicketProfileId } from "../domain/profiles.js";
import type { MajikTicketDocument } from "../domain/ticket-document.js";
import { MAX_METADATA_BASE64_STRING_BYTES, parseStrictJsonText } from "../validation/strict-json.js";
import { getOwnDataProperty, isPlainRecord } from "../validation/common.js";

/** The authority integration must authenticate this resolver against an out-of-band trust anchor. */
export interface MetadataOriginTrustResolver {
  /** Return true only when this origin is authenticated for the exact ticket authority. */
  isMetadataOriginTrustedForAuthority(authorityId: string, input: string | URL): Promise<boolean>;
}

/**
 * A single HTTP response. Redirects are surfaced to the service and must never
 * be followed automatically by the transport.
 */
export interface MetadataRefreshHttpResponse {
  readonly status: number;
  readonly contentType?: string;
  readonly location?: string;
  readonly body?: Uint8Array;
}

/**
 * One-hop HTTPS transport for opt-in metadata refresh.
 *
 * Implementations are security-sensitive host code. For every request they
 * MUST resolve all DNS answers immediately before connecting, reject the
 * request if any answer is not globally routable, pin the socket to a checked
 * address (and verify the connected peer), preserve TLS hostname validation,
 * avoid untrusted proxy routing, enforce the supplied timeout and response
 * byte ceiling while streaming, and return redirects without following them.
 * The service validates every redirect as a new independently trusted hop.
 */
export interface MetadataRefreshProvider {
  /** Fetch exactly one hop; redirect following is forbidden and handled by the service. */
  fetchOne(
    url: URL,
    options: {
      readonly method: "GET";
      readonly redirect: "manual";
      readonly timeoutMs: number;
      readonly maxResponseBytes: number;
      readonly signal: AbortSignal;
    },
  ): Promise<MetadataRefreshHttpResponse>;
}

/** Reasons an optional metadata refresh can leave the original document unchanged. */
export type MetadataRefreshUnchangedReason =
  | "missing-metadata"
  | "missing-refresh-url"
  | "invalid-refresh-url"
  | "untrusted-origin"
  | "trust-unavailable"
  | "redirect-invalid"
  | "redirect-loop"
  | "redirect-limit"
  | "http-error"
  | "invalid-content-type"
  | "response-too-large"
  | "invalid-utf8"
  | "invalid-json"
  | "invalid-metadata"
  | "provider-error"
  | "timeout"
  | "aborted";

/** Result of an explicit metadata refresh; unchanged outcomes retain the input document. */
export type MetadataRefreshOutcome<
  P extends TicketProfileId,
  TMetadata extends TicketMetadata,
> =
  | {
      readonly status: "updated";
      readonly document: MajikTicketDocument<P, TMetadata>;
      readonly sourceUrl: string;
      readonly resolvedUrl: string;
      readonly redirectsFollowed: number;
    }
  | {
      readonly status: "unchanged";
      /** Always the exact input snapshot; failed refreshes never replace local metadata. */
      readonly document: MajikTicketDocument<P, TMetadata>;
      readonly reason: MetadataRefreshUnchangedReason;
    };

/** Configuration for the opt-in metadata refresh service and its bounded HTTP provider. */
export interface MajikTicketMetadataRefreshOptions {
  readonly provider: MetadataRefreshProvider;
  readonly trustResolver: MetadataOriginTrustResolver;
  /** Overall operation deadline, including all network hops. Defaults to five seconds. */
  readonly timeoutMs?: number;
  /** Maximum uncompressed HTTP response body. Defaults to 25 MiB; final V1 metadata remains subject to its 64 KiB encoded-format limit. */
  readonly maxResponseBytes?: number;
  /** Maximum manually validated redirects. Defaults to three. */
  readonly maxRedirects?: number;
}

const MAX_METADATA_REFRESH_RESPONSE_BYTES = 25 * 1024 * 1024;
const MAX_METADATA_TIMEOUT_MS = 30_000;
const MAX_METADATA_REDIRECTS = 3;
const REDIRECT_STATUSES: readonly number[] = Object.freeze([301, 302, 303, 307, 308]);
const FORBIDDEN_METADATA_RESPONSE_KEYS = new Set([
  "format", "protocolVersion", "ticketId", "authorityId", "issuerId",
  "profile", "profileData", "validity", "usage", "signingPolicy",
  "holderPolicy", "extensions", "proofs", "trustState", "eligible",
  "eligibility", "revoked", "redemption", "verificationStatus", "status",
  "eventId", "eventState", "scheduleRevisionAtIssue", "issuedAt",
  "expiresAt", "notBefore", "validUntil", "signerId", "holderId",
]);

/** Internal typed failure used to convert refresh problems into a safe unchanged outcome. */
class MetadataRefreshFailure extends Error {
  /** Create an internal refresh failure with its stable public reason code. */
  constructor(readonly reason: MetadataRefreshUnchangedReason) {
    super(reason);
    this.name = "MetadataRefreshFailure";
  }
}

function fail(reason: MetadataRefreshUnchangedReason): never {
  throw new MetadataRefreshFailure(reason);
}

function parseHttpsUrl(value: string): URL | undefined {
  try {
    const url = new URL(value);
    if (
      url.protocol !== "https:" ||
      url.username.length > 0 ||
      url.password.length > 0 ||
      url.hash.length > 0 ||
      value.includes("#") ||
      url.port.length > 0 ||
      url.search.length > 0 ||
      url.href.length > 2_048 ||
      url.hostname.length === 0
    ) return undefined;
    return url;
  } catch {
    return undefined;
  }
}

function waitForAbortable<T>(promise: Promise<T>, signal: AbortSignal): Promise<T> {
  if (signal.aborted) return Promise.reject(signal.reason ?? new Error("Metadata refresh was aborted."));
  return new Promise<T>((resolve, reject) => {
    const onAbort = () => {
      signal.removeEventListener("abort", onAbort);
      reject(signal.reason ?? new Error("Metadata refresh was aborted."));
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

function isJsonContentType(value: string | undefined): boolean {
  if (typeof value !== "string") return false;
  const mediaType = value.split(";", 1)[0]!.trim().toLowerCase();
  return mediaType === "application/json" ||
    /^application\/[a-z0-9!#$&^_.+-]+\+json$/.test(mediaType);
}

/**
 * Explicit metadata refresh for an already-parsed ticket document.
 *
 * The service is deliberately absent from parse, verify, serialize, and redeem
 * paths. Callers must invoke refresh() themselves. It authenticates each
 * request origin using the independently trusted authority resolver, handles
 * redirects one hop at a time, bounds/decodes the response, and delegates
 * metadata schema validation and immutable snapshot creation to the document.
 */
export class MajikTicketMetadataRefreshService {
  readonly #fetchOne: MetadataRefreshProvider["fetchOne"];
  readonly #isMetadataOriginTrustedForAuthority: MetadataOriginTrustResolver["isMetadataOriginTrustedForAuthority"];
  readonly #timeoutMs: number;
  readonly #maxResponseBytes: number;
  readonly #maxRedirects: number;

  /** Configure explicit metadata refresh with an authenticated origin resolver and bounded provider. */
  constructor(options: MajikTicketMetadataRefreshOptions) {
    if (!options || typeof options !== "object") {
      throw new TypeError("Metadata refresh options are required.");
    }
    if (!options.provider || typeof options.provider.fetchOne !== "function") {
      throw new TypeError("A single-hop MetadataRefreshProvider is required.");
    }
    if (!options.trustResolver || typeof options.trustResolver.isMetadataOriginTrustedForAuthority !== "function") {
      throw new TypeError("An authenticated metadata-origin trust resolver is required.");
    }
    const timeoutMs = options.timeoutMs ?? 5_000;
    const maxResponseBytes = options.maxResponseBytes ?? MAX_METADATA_REFRESH_RESPONSE_BYTES;
    const maxRedirects = options.maxRedirects ?? MAX_METADATA_REDIRECTS;
    if (!Number.isSafeInteger(timeoutMs) || timeoutMs < 1 || timeoutMs > MAX_METADATA_TIMEOUT_MS) {
      throw new RangeError("Metadata refresh timeout must be between 1 and 30000 milliseconds.");
    }
    if (
      !Number.isSafeInteger(maxResponseBytes) ||
      maxResponseBytes < 1 ||
      maxResponseBytes > MAX_METADATA_REFRESH_RESPONSE_BYTES
    ) {
      throw new RangeError("Metadata refresh response limit must be between 1 and 26214400 bytes (25 MiB).");
    }
    if (!Number.isSafeInteger(maxRedirects) || maxRedirects < 0 || maxRedirects > MAX_METADATA_REDIRECTS) {
      throw new RangeError("Metadata refresh redirect limit must be between 0 and 3.");
    }
    // Capture the exact call targets so later mutation of the supplied objects
    // cannot swap the transport or trust resolver after construction.
    this.#fetchOne = options.provider.fetchOne.bind(options.provider);
    this.#isMetadataOriginTrustedForAuthority =
      options.trustResolver.isMetadataOriginTrustedForAuthority.bind(options.trustResolver);
    this.#timeoutMs = timeoutMs;
    this.#maxResponseBytes = maxResponseBytes;
    this.#maxRedirects = maxRedirects;
    Object.freeze(this);
  }

  /**
   * Attempt an explicit refresh. On every failure the returned document is the
   * original instance and its locally stored metadata remains available.
   */
  async refresh<
    P extends TicketProfileId,
    TMetadata extends TicketMetadata,
  >(
    document: MajikTicketDocument<P, TMetadata>,
    options: { readonly signal?: AbortSignal } = {},
  ): Promise<MetadataRefreshOutcome<P, TMetadata>> {
    const unchanged = (
      reason: MetadataRefreshUnchangedReason,
    ): MetadataRefreshOutcome<P, TMetadata> => Object.freeze({
      status: "unchanged",
      document,
      reason,
    });

    const metadata = document.metadata;
    if (metadata === undefined) return unchanged("missing-metadata");
    const metadataRecord = metadata as Readonly<Record<string, unknown>>;
    const refreshUrlValue = metadataRecord.metadataRefreshUrl;
    if (refreshUrlValue === undefined) return unchanged("missing-refresh-url");
    if (typeof refreshUrlValue !== "string") return unchanged("invalid-refresh-url");
    const sourceUrl = parseHttpsUrl(refreshUrlValue);
    if (!sourceUrl || sourceUrl.search.length > 0) return unchanged("invalid-refresh-url");

    const callerSignal = options.signal;
    if (callerSignal?.aborted) return unchanged("aborted");

    const controller = new AbortController();
    const abortFromCaller = () => controller.abort(callerSignal?.reason);
    callerSignal?.addEventListener("abort", abortFromCaller, { once: true });
    const timeout = setTimeout(() => controller.abort(new Error("Metadata refresh timed out.")), this.#timeoutMs);

    try {
      let currentUrl = sourceUrl;
      let redirectsFollowed = 0;
      const visited = new Set<string>();

      while (true) {
        if (controller.signal.aborted) {
          fail(callerSignal?.aborted ? "aborted" : "timeout");
        }
        if (visited.has(currentUrl.href)) fail("redirect-loop");
        visited.add(currentUrl.href);

        let trusted: boolean;
        try {
          trusted = await waitForAbortable(
            this.#isMetadataOriginTrustedForAuthority(document.authorityId, new URL(currentUrl.href)),
            controller.signal,
          );
        } catch {
          if (controller.signal.aborted) {
            fail(callerSignal?.aborted ? "aborted" : "timeout");
          }
          fail("trust-unavailable");
        }
        if (!trusted) fail("untrusted-origin");

        const requestOptions = Object.freeze({
          method: "GET" as const,
          redirect: "manual" as const,
          timeoutMs: this.#timeoutMs,
          maxResponseBytes: this.#maxResponseBytes,
          signal: controller.signal,
        });
        const response = await waitForAbortable(
          this.#fetchOne(new URL(currentUrl.href), requestOptions),
          controller.signal,
        );
        if (!isPlainRecord(response)) fail("provider-error");

        // Read response values from own data descriptors only. A provider
        // response with accessors or an exotic prototype is rejected above;
        // these reads also avoid invoking a Proxy get trap.
        const status = getOwnDataProperty(response, "status");
        const contentType = getOwnDataProperty(response, "contentType");
        const location = getOwnDataProperty(response, "location");
        const responseBody = getOwnDataProperty(response, "body");
        if (!Number.isSafeInteger(status) || (status as number) < 100 || (status as number) > 599) {
          fail("provider-error");
        }

        if (REDIRECT_STATUSES.includes(status as number)) {
          if (redirectsFollowed >= this.#maxRedirects) fail("redirect-limit");
          if (
            typeof location !== "string" ||
            location.length === 0 ||
            location.length > 2_048 ||
            location.trim() !== location ||
            location.split("").some((character) => {
              const code = character.charCodeAt(0);
              return code <= 0x1f || code === 0x7f;
            })
          ) fail("redirect-invalid");
          let nextUrl: URL;
          try {
            nextUrl = new URL(location, currentUrl);
          } catch {
            fail("redirect-invalid");
          }
          const normalized = parseHttpsUrl(nextUrl.href);
          if (!normalized || normalized.search.length > 0) fail("redirect-invalid");
          currentUrl = normalized;
          redirectsFollowed += 1;
          continue;
        }

        if (status !== 200) fail("http-error");
        if (!isJsonContentType(typeof contentType === "string" ? contentType : undefined)) fail("invalid-content-type");
        if (
          !(responseBody instanceof Uint8Array) ||
          Object.getPrototypeOf(responseBody) !== Uint8Array.prototype
        ) fail("invalid-metadata");
        if (responseBody.byteLength > this.#maxResponseBytes) fail("response-too-large");
        const boundedBody = Uint8Array.from(responseBody);

        let jsonText: string;
        try {
          jsonText = new TextDecoder("utf-8", { fatal: true }).decode(boundedBody);
        } catch {
          fail("invalid-utf8");
        }

        let parsed: unknown;
        try {
          // Duplicate keys and non-JSON values are rejected by the strict parser.
          parsed = parseStrictJsonText(jsonText, {
            maxInputBytes: this.#maxResponseBytes,
            maxStringBytes: MAX_METADATA_BASE64_STRING_BYTES,
          });
        } catch {
          fail("invalid-json");
        }
        if (!isPlainRecord(parsed)) fail("invalid-metadata");
        for (const key of Object.keys(parsed)) {
          if (FORBIDDEN_METADATA_RESPONSE_KEYS.has(key)) fail("invalid-metadata");
        }

        // The refresh endpoint is an unsigned source hint. A response cannot
        // silently retarget future refreshes to another endpoint.
        if (
          Object.hasOwn(parsed, "metadataRefreshUrl") &&
          parsed.metadataRefreshUrl !== refreshUrlValue
        ) fail("invalid-metadata");
        // The network payload is unknown at compile time. `withMetadata()`
        // performs the authoritative runtime validation for this document's
        // profile before constructing the immutable typed snapshot.
        const replacementMetadata = {
          ...parsed,
          metadataRefreshUrl: refreshUrlValue,
        } as unknown as TMetadata;

        let updated: MajikTicketDocument<P, TMetadata>;
        try {
          updated = document.withMetadata(replacementMetadata);
        } catch {
          fail("invalid-metadata");
        }

        return Object.freeze({
          status: "updated" as const,
          document: updated,
          sourceUrl: sourceUrl.href,
          resolvedUrl: currentUrl.href,
          redirectsFollowed,
        });
      }
    } catch (error) {
      if (error instanceof MetadataRefreshFailure) return unchanged(error.reason);
      if (controller.signal.aborted) {
        return unchanged(callerSignal?.aborted ? "aborted" : "timeout");
      }
      return unchanged("provider-error");
    } finally {
      clearTimeout(timeout);
      callerSignal?.removeEventListener("abort", abortFromCaller);
    }
  }
}
