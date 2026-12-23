import { execFile } from "node:child_process";
import { mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { promisify } from "node:util";
import { createServer as createHttpServer, type RequestListener, type Server as HttpServer } from "node:http";
import { createServer as createHttpsServer, type Server as HttpsServer } from "node:https";
import type { TLSSocket } from "node:tls";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { isPublicMetadataAddress } from "../../src/adapters/node-metadata-refresh-provider.js";
import {
  createNodeMetadataRefreshProviderForTesting,
} from "../../src/adapters/internal/node-metadata-refresh-provider-transport.js";

type LocalServer = HttpServer | HttpsServer;
type DnsAnswer = { readonly address: string; readonly family: number };
type LookupAll = (hostname: string) => Promise<readonly DnsAnswer[]>;

const hostname = "metadata-refresh.test";
const endpoint = new URL("https://metadata-refresh.test/events/one");
const execFileAsync = promisify(execFile);
let tlsDirectory = "";
let opensslExecutable = "";

let trustedCa: Buffer;
let trustedServerCertificate: Buffer;
let trustedServerKey: Buffer;
let untrustedServerCertificate: Buffer;
let untrustedServerKey: Buffer;

function deferred<T>() {
  let resolve!: (value: T | PromiseLike<T>) => void;
  const promise = new Promise<T>((resolvePromise) => {
    resolve = resolvePromise;
  });
  return { promise, resolve };
}

async function listen(server: LocalServer): Promise<number> {
  await new Promise<void>((resolve, reject) => {
    const onError = (error: Error): void => {
      server.off("listening", onListening);
      reject(error);
    };
    const onListening = (): void => {
      server.off("error", onError);
      resolve();
    };
    server.once("error", onError);
    server.once("listening", onListening);
    server.listen(0, "127.0.0.1");
  });

  const address = server.address();
  if (!address || typeof address === "string") {
    throw new Error("The local integration server did not bind to a TCP port.");
  }
  return address.port;
}

async function closeServer(server: LocalServer): Promise<void> {
  if (!server.listening) return;
  server.closeAllConnections();
  await new Promise<void>((resolve, reject) => {
    server.close((error) => {
      if (error) reject(error);
      else resolve();
    });
  });
}

function testRequestOptions(
  signal: AbortSignal = new AbortController().signal,
  maxResponseBytes = 65_536,
) {
  return {
    method: "GET" as const,
    redirect: "manual" as const,
    timeoutMs: 5_000,
    maxResponseBytes,
    signal,
  };
}

function localLookup(): LookupAll {
  return async () => [{ address: "127.0.0.1", family: 4 }];
}

function providerFor(
  port: number,
  lookupAll: LookupAll = localLookup(),
  options: {
    readonly ca?: Buffer;
    readonly getPeerAddress?: (socket: TLSSocket) => string | undefined;
  } = {},
) {
  return createNodeMetadataRefreshProviderForTesting({
    lookupAll,
    isPublicAddress: (address) =>
      address === "127.0.0.1" || isPublicMetadataAddress(address),
    ca: options.ca ?? trustedCa,
    port,
    ...(options.getPeerAddress ? { getPeerAddress: options.getPeerAddress } : {}),
  });
}

function httpsServer(
  handler: RequestListener,
  certificate = trustedServerCertificate,
  key = trustedServerKey,
): HttpsServer {
  return createHttpsServer({ cert: certificate, key }, handler);
}

beforeAll(async () => {
  const windowsCandidates = process.platform === "win32"
    ? [
        join(process.env.ProgramFiles ?? "C:\\Program Files", "Git", "usr", "bin", "openssl.exe"),
        join(process.env["ProgramFiles(x86)"] ?? "C:\\Program Files (x86)", "Git", "usr", "bin", "openssl.exe"),
      ]
    : [];
  const candidates = [process.env.OPENSSL_BIN, ...windowsCandidates, "openssl"]
    .filter((candidate): candidate is string => Boolean(candidate));
  for (const candidate of candidates) {
    try {
      await execFileAsync(candidate, ["version"], { windowsHide: true });
      opensslExecutable = candidate;
      break;
    } catch {
      // Try the next conventional OpenSSL location.
    }
  }
  if (!opensslExecutable) {
    throw new Error(
      "The live HTTPS integration suite requires OpenSSL 1.1.1+; set OPENSSL_BIN or add openssl to PATH.",
    );
  }

  tlsDirectory = await mkdtemp(join(tmpdir(), "majik-ticket-live-https-"));
  const trusted = await generateLocalCertificateAuthority("trusted");
  const untrusted = await generateLocalCertificateAuthority("untrusted");
  trustedCa = trusted.ca;
  trustedServerCertificate = trusted.certificate;
  trustedServerKey = trusted.key;
  untrustedServerCertificate = untrusted.certificate;
  untrustedServerKey = untrusted.key;
}, 60_000);

afterAll(async () => {
  if (tlsDirectory) await rm(tlsDirectory, { recursive: true, force: true });
});

async function generateLocalCertificateAuthority(name: string): Promise<{
  readonly ca: Buffer;
  readonly certificate: Buffer;
  readonly key: Buffer;
}> {
  const path = (suffix: string): string => join(tlsDirectory, name + "-" + suffix);
  const caKey = path("ca-key.pem");
  const caCertificate = path("ca.pem");
  const serverKey = path("server-key.pem");
  const request = path("server.csr");
  const serverCertificate = path("server.pem");
  const extensions = path("server.ext");

  await writeFile(
    extensions,
    [
      "basicConstraints=critical,CA:FALSE",
      "keyUsage=critical,digitalSignature,keyEncipherment",
      "extendedKeyUsage=serverAuth",
      "subjectAltName=DNS:metadata-refresh.test",
      "",
    ].join("\n"),
    "utf8",
  );

  const runOpenSsl = async (args: string[]): Promise<void> => {
    await execFileAsync(opensslExecutable, args, { windowsHide: true });
  };

  await runOpenSsl([
    "req", "-x509", "-newkey", "rsa:2048", "-nodes",
    "-keyout", caKey, "-out", caCertificate, "-days", "2",
    "-subj", "/CN=MajikTicket " + name + " Integration CA",
    "-addext", "basicConstraints=critical,CA:TRUE",
    "-addext", "keyUsage=critical,keyCertSign,cRLSign",
  ]);
  await runOpenSsl([
    "req", "-newkey", "rsa:2048", "-nodes",
    "-keyout", serverKey, "-out", request,
    "-subj", "/CN=metadata-refresh.test",
  ]);
  await runOpenSsl([
    "x509", "-req", "-in", request,
    "-CA", caCertificate, "-CAkey", caKey, "-CAcreateserial",
    "-out", serverCertificate, "-days", "2", "-sha256",
    "-extfile", extensions,
  ]);

  return {
    ca: await readFile(caCertificate),
    certificate: await readFile(serverCertificate),
    key: await readFile(serverKey),
  };
}

describe("NodeMetadataRefreshProvider live HTTPS transport", () => {
  it("pins the first DNS answer and completes a trusted TLS request with the original SNI", async () => {
    let requests = 0;
    let serverName: string | undefined;
    const server = httpsServer((_request, response) => {
      requests += 1;
      response.writeHead(200, { "content-type": "application/json" });
      response.end('{"ok":true}');
    });
    server.on("secureConnection", (socket) => {
      const negotiatedServerName = socket.servername;
      serverName = typeof negotiatedServerName === "string"
        ? negotiatedServerName
        : undefined;
    });

    try {
      const port = await listen(server);
      let resolverCalls = 0;
      const provider = providerFor(port, async (resolvedHostname) => {
        expect(resolvedHostname).toBe(hostname);
        resolverCalls += 1;
        return resolverCalls === 1
          ? [{ address: "127.0.0.1", family: 4 }]
          : [{ address: "127.0.0.2", family: 4 }];
      });

      const response = await provider.fetchOne(endpoint, testRequestOptions());

      expect(response.status).toBe(200);
      expect(new TextDecoder().decode(response.body)).toBe('{"ok":true}');
      expect(resolverCalls).toBe(1);
      expect(requests).toBe(1);
      expect(serverName).toBe(hostname);
    } finally {
      await closeServer(server);
    }
  });

  it("rejects mixed loopback and private DNS answers before opening a connection", async () => {
    let requests = 0;
    const server = httpsServer((_request, response) => {
      requests += 1;
      response.end("unexpected");
    });

    try {
      const port = await listen(server);
      const provider = providerFor(port, async () => [
        { address: "127.0.0.1", family: 4 },
        { address: "10.1.2.3", family: 4 },
      ]);

      await expect(provider.fetchOne(endpoint, testRequestOptions()))
        .rejects.toThrow(/non-public or reserved/);
      expect(requests).toBe(0);
    } finally {
      await closeServer(server);
    }
  });

  it("rejects a trusted certificate whose SAN does not match the requested hostname", async () => {
    let requests = 0;
    const server = httpsServer((_request, response) => {
      requests += 1;
      response.end("unexpected");
    });

    try {
      const port = await listen(server);
      const provider = providerFor(port);
      await expect(provider.fetchOne(
        new URL("https://wrong-metadata-refresh.test/events/one"),
        testRequestOptions(),
      )).rejects.toThrow();
      expect(requests).toBe(0);
    } finally {
      await closeServer(server);
    }
  });

  it("rejects a certificate chain that is not signed by the configured test CA", async () => {
    let requests = 0;
    const server = httpsServer(
      (_request, response) => {
        requests += 1;
        response.end("unexpected");
      },
      untrustedServerCertificate,
      untrustedServerKey,
    );

    try {
      const port = await listen(server);
      const provider = providerFor(port);
      await expect(provider.fetchOne(endpoint, testRequestOptions())).rejects.toThrow();
      expect(requests).toBe(0);
    } finally {
      await closeServer(server);
    }
  });

  it("rejects a TLS connection when the observed peer differs from the pinned address", async () => {
    let requests = 0;
    const server = httpsServer((_request, response) => {
      requests += 1;
      response.end("unexpected");
    });

    try {
      const port = await listen(server);
      const provider = providerFor(port, localLookup(), {
        getPeerAddress: () => "127.0.0.2",
      });

      await expect(provider.fetchOne(endpoint, testRequestOptions()))
        .rejects.toThrow(/peer identity or pinned address/);
      expect(requests).toBe(1);
    } finally {
      await closeServer(server);
    }
  });

  it.skipIf(!(
    Number(process.versions.node.split(".")[0]) > 22 ||
    (Number(process.versions.node.split(".")[0]) === 22 &&
      Number(process.versions.node.split(".")[1]) >= 21)
  ))("bypasses all configured environment proxies on Node.js 22.21.0 and newer", async () => {
    let originRequests = 0;
    let proxyConnections = 0;
    const origin = httpsServer((_request, response) => {
      originRequests += 1;
      response.end("direct");
    });
    const proxy = createHttpServer();
    proxy.on("connect", (_request, socket) => {
      proxyConnections += 1;
      socket.end("HTTP/1.1 502 Proxy trap reached\r\nConnection: close\r\n\r\n");
    });
    proxy.on("request", (_request, response) => {
      proxyConnections += 1;
      response.writeHead(502);
      response.end("Proxy trap reached");
    });
    const names = process.platform === "win32"
      ? ["HTTPS_PROXY", "HTTP_PROXY", "ALL_PROXY", "NO_PROXY"]
      : [
          "HTTPS_PROXY", "https_proxy", "HTTP_PROXY", "http_proxy",
          "ALL_PROXY", "all_proxy", "NO_PROXY", "no_proxy",
        ];
    const previous = new Map(names.map((name) => [name, process.env[name]]));

    try {
      const [originPort, proxyPort] = await Promise.all([listen(origin), listen(proxy)]);
      const proxyUrl = "http://127.0.0.1:" + proxyPort;
      for (const name of names) {
        process.env[name] = /NO_PROXY/i.test(name) ? "" : proxyUrl;
      }

      const provider = providerFor(originPort);
      const response = await provider.fetchOne(endpoint, testRequestOptions());

      expect(response.status).toBe(200);
      expect(new TextDecoder().decode(response.body)).toBe("direct");
      expect(originRequests).toBe(1);
      expect(proxyConnections).toBe(0);
    } finally {
      for (const name of names) {
        const value = previous.get(name);
        if (value === undefined) delete process.env[name];
        else process.env[name] = value;
      }
      await Promise.all([closeServer(origin), closeServer(proxy)]);
    }
  });

  it("closes an accepted HTTPS request when its caller aborts", async () => {
    const accepted = deferred<void>();
    const responseClosed = deferred<void>();
    const server = httpsServer((_request, response) => {
      accepted.resolve();
      response.once("close", () => responseClosed.resolve());
    });
    const controller = new AbortController();

    try {
      const port = await listen(server);
      const provider = providerFor(port);
      const pending = provider.fetchOne(endpoint, testRequestOptions(controller.signal));

      await accepted.promise;
      controller.abort(new Error("integration request cancelled"));

      await expect(pending).rejects.toThrow("integration request cancelled");
      await responseClosed.promise;
    } finally {
      await closeServer(server);
    }
  });

  it("returns redirect metadata without contacting the second local HTTPS endpoint", async () => {
    let redirectedRequests = 0;
    let redirectPort = 443;
    const redirected = httpsServer((_request, response) => {
      redirectedRequests += 1;
      response.end("must not be requested");
    });
    const origin = httpsServer((_request, response) => {
      response.writeHead(302, {
        location: "https://metadata-refresh.test:" + redirectPort + "/redirect-target",
      });
      response.end();
    });

    try {
      const [targetPort, originPort] = await Promise.all([
        listen(redirected),
        listen(origin),
      ]);
      redirectPort = targetPort;
      const provider = providerFor(originPort);
      const response = await provider.fetchOne(endpoint, testRequestOptions());

      expect(response.status).toBe(302);
      expect(response.location).toBe(
        "https://metadata-refresh.test:" + targetPort + "/redirect-target",
      );
      expect(redirectedRequests).toBe(0);
    } finally {
      await Promise.all([closeServer(origin), closeServer(redirected)]);
    }
  });

  it("accepts a chunked response below the configured byte ceiling", async () => {
    const body = Buffer.from('{"message":"small"}');
    const server = httpsServer((_request, response) => {
      response.writeHead(200, { "content-type": "application/json" });
      response.write(body.subarray(0, 5));
      response.end(body.subarray(5));
    });

    try {
      const port = await listen(server);
      const provider = providerFor(port);
      const response = await provider.fetchOne(
        endpoint,
        testRequestOptions(new AbortController().signal, body.byteLength + 1),
      );

      expect(response.status).toBe(200);
      const responseBody = response.body;
      if (responseBody === undefined) {
        throw new Error("Successful metadata response did not include a body.");
      }
      expect(Buffer.from(responseBody)).toEqual(body);
    } finally {
      await closeServer(server);
    }
  });

  it("terminates a chunked response when the first chunk crosses the byte ceiling", async () => {
    const responseClosed = deferred<void>();
    let closed = false;
    let trailingWriteAttempted = false;
    let overflowTimer: ReturnType<typeof setTimeout> | undefined;
    let trailingTimer: ReturnType<typeof setTimeout> | undefined;
    const server = httpsServer((_request, response) => {
      response.writeHead(200, { "content-type": "application/octet-stream" });
      response.once("close", () => {
        closed = true;
        responseClosed.resolve();
      });
      response.write(Buffer.alloc(12, 0x61));
      overflowTimer = setTimeout(() => {
        if (closed) return;
        response.write(Buffer.alloc(8, 0x62));
        trailingTimer = setTimeout(() => {
          if (closed) return;
          trailingWriteAttempted = true;
          response.write(Buffer.alloc(1024 * 1024, 0x63));
          response.end();
        }, 250);
      }, 20);
    });

    try {
      const port = await listen(server);
      const provider = providerFor(port);
      await expect(provider.fetchOne(
        endpoint,
        testRequestOptions(new AbortController().signal, 16),
      )).rejects.toThrow(/response-size limit/);

      await responseClosed.promise;
      expect(closed).toBe(true);
      expect(trailingWriteAttempted).toBe(false);
    } finally {
      if (overflowTimer) clearTimeout(overflowTimer);
      if (trailingTimer) clearTimeout(trailingTimer);
      await closeServer(server);
    }
  });
});
