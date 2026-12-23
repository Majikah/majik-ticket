import { EventEmitter } from "node:events";
import type { Agent, RequestOptions } from "node:https";
import { beforeEach, describe, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => ({
  dnsLookup: vi.fn(),
  httpsRequest: vi.fn(),
}));

vi.mock("node:dns/promises", () => ({
  lookup: mocks.dnsLookup,
}));

vi.mock("node:https", async (importOriginal) => {
  const actual = await importOriginal<typeof import("node:https")>();
  return {
    ...actual,
    request: mocks.httpsRequest,
  };
});

import {
  NodeMetadataRefreshProvider,
  isPublicMetadataAddress,
} from "../../src/adapters/node-metadata-refresh-provider.js";

function configureHttpsResponse(options: {
  readonly status?: number;
  readonly headers?: Record<string, string>;
  readonly body?: Uint8Array;
  readonly remoteAddress?: string;
} = {}): void {
  mocks.httpsRequest.mockImplementation((_url, requestOptions, callback) => {
    const requestEvents = new EventEmitter() as EventEmitter & {
      setTimeout: ReturnType<typeof vi.fn>;
      end: ReturnType<typeof vi.fn>;
      destroy: ReturnType<typeof vi.fn>;
    };
    requestEvents.setTimeout = vi.fn();
    requestEvents.end = vi.fn(() => {
      const response = new EventEmitter() as EventEmitter & {
        statusCode: number;
        headers: Record<string, string>;
        socket: { authorized: boolean; remoteAddress: string };
        maxHeadersCount?: number;
        destroy: ReturnType<typeof vi.fn>;
      };
      response.statusCode = options.status ?? 200;
      response.headers = options.headers ?? { "content-type": "application/json" };
      response.socket = {
        authorized: true,
        remoteAddress: options.remoteAddress ?? "8.8.8.8",
      };
      response.destroy = vi.fn();
      callback(response);
      queueMicrotask(() => {
        if (options.body && response.statusCode === 200) response.emit("data", Buffer.from(options.body));
        response.emit("end");
      });
    });
    requestEvents.destroy = vi.fn((error?: Error) => {
      if (error) queueMicrotask(() => requestEvents.emit("error", error));
      return requestEvents;
    });
    return requestEvents;
  });
}

describe("NodeMetadataRefreshProvider", () => {
  beforeEach(() => {
    vi.resetAllMocks();
    mocks.dnsLookup.mockResolvedValue([{ address: "8.8.8.8", family: 4 }]);
  });

  it("allows only conservative public unicast addresses", () => {
    for (const address of [
      "8.8.8.8",
      "1.1.1.1",
      "2606:4700:4700::1111",
      "2001:4860:4860::8888",
    ]) {
      expect(isPublicMetadataAddress(address), address).toBe(true);
    }

    for (const address of [
      "0.0.0.0",
      "10.0.0.1",
      "100.64.0.1",
      "127.0.0.1",
      "169.254.169.254",
      "172.16.0.1",
      "192.0.0.1",
      "192.0.2.1",
      "192.31.196.1",
      "192.52.193.1",
      "192.168.1.1",
      "192.175.48.1",
      "198.18.0.1",
      "198.51.100.1",
      "203.0.113.1",
      "224.0.0.1",
      "240.0.0.1",
      "::",
      "::1",
      "::ffff:127.0.0.1",
      "fc00::1",
      "fe80::1",
      "ff02::1",
      "2001:db8::1",
      "2002::1",
      "3fff::1",
    ]) {
      expect(isPublicMetadataAddress(address), address).toBe(false);
    }

    expect(isPublicMetadataAddress("not-an-ip")).toBe(false);
  });

  it("is frozen and performs a pinned, bodyless GET with strict transport settings", async () => {
    const body = new TextEncoder().encode('{"name":"Event","startsAt":"2027-04-01T09:00:00.000Z"}');
    configureHttpsResponse({ body });
    const provider = new NodeMetadataRefreshProvider();

    expect(Object.isFrozen(provider)).toBe(true);
    expect(Object.isFrozen(NodeMetadataRefreshProvider.prototype)).toBe(true);
    expect(Object.isFrozen(NodeMetadataRefreshProvider)).toBe(true);

    const response = await provider.fetchOne(
      new URL("https://metadata.example.test/events/one"),
      {
        method: "GET",
      redirect: "manual",
        timeoutMs: 5_000,
        maxResponseBytes: 65_536,
        signal: new AbortController().signal,
      },
    );

    expect(response.status).toBe(200);
    expect(response.body).toEqual(body);
    expect(Object.getPrototypeOf(response.body)).toBe(Uint8Array.prototype);

    expect(mocks.dnsLookup).toHaveBeenCalledWith(
      "metadata.example.test",
      { all: true, verbatim: true },
    );
    expect(mocks.httpsRequest).toHaveBeenCalledTimes(1);
    const requestOptions = mocks.httpsRequest.mock.calls[0]![1] as RequestOptions & { ALPNProtocols?: readonly string[] };
    expect(requestOptions.method).toBe("GET");
    expect(Object.isFrozen(requestOptions)).toBe(true);
    expect(Object.isFrozen(requestOptions.headers)).toBe(true);
    expect(requestOptions.agent).toBeInstanceOf(Object);
    expect(Object.keys((requestOptions.agent as Agent).options.proxyEnv ?? {})).toHaveLength(0);
    expect(requestOptions.rejectUnauthorized).toBe(true);
    expect(requestOptions.minVersion).toBe("TLSv1.2");
    expect(requestOptions.ALPNProtocols).toEqual(["http/1.1"]);
    expect(requestOptions.maxHeaderSize).toBe(8_192);
    expect(requestOptions.headers).toEqual({
      accept: "application/json",
      "accept-encoding": "identity",
      connection: "close",
    });

    const lookup = requestOptions.lookup!;
    let pinned: { address?: string; family?: number } = {};
    lookup("metadata.example.test", {} as never, (error, address, family) => {
      expect(error).toBeNull();
      if (typeof address === "string") {
        pinned = { address, family };
      } else {
        pinned = { address: address[0]?.address, family: address[0]?.family };
      }
    });
    expect(pinned).toEqual({ address: "8.8.8.8", family: 4 });
  });

  it("rejects the entire DNS result when any answer is non-public", async () => {
    mocks.dnsLookup.mockResolvedValue([
      { address: "8.8.8.8", family: 4 },
      { address: "127.0.0.1", family: 4 },
    ]);
    const provider = new NodeMetadataRefreshProvider();

    await expect(provider.fetchOne(
      new URL("https://metadata.example.test/events/one"),
      {
        method: "GET",
      redirect: "manual",
        timeoutMs: 5_000,
        maxResponseBytes: 65_536,
        signal: new AbortController().signal,
      },
    )).rejects.toThrow(/non-public or reserved/);
    expect(mocks.httpsRequest).not.toHaveBeenCalled();
  });

  it("accepts the bounded 25 MiB response ceiling and rejects larger caller limits", async () => {
    const provider = new NodeMetadataRefreshProvider();
    configureHttpsResponse({ body: new TextEncoder().encode("{}") });

    const response = await provider.fetchOne(
      new URL("https://metadata.example.test/events/one"),
      {
        method: "GET",
        redirect: "manual",
        timeoutMs: 5_000,
        maxResponseBytes: 25 * 1024 * 1024,
        signal: new AbortController().signal,
      },
    );
    expect(response.status).toBe(200);
    expect(mocks.httpsRequest).toHaveBeenCalledTimes(1);

    await expect(provider.fetchOne(
      new URL("https://metadata.example.test/events/one"),
      {
        method: "GET",
        redirect: "manual",
        timeoutMs: 5_000,
        maxResponseBytes: 25 * 1024 * 1024 + 1,
        signal: new AbortController().signal,
      },
    )).rejects.toThrow(/response size is outside the supported bound/);
    expect(mocks.dnsLookup).toHaveBeenCalledTimes(1);
    expect(mocks.httpsRequest).toHaveBeenCalledTimes(1);
  });

  it("rejects unsafe URL ports, schemes, credentials, and fragments before DNS", async () => {
    const provider = new NodeMetadataRefreshProvider();
    const options = {
      method: "GET" as const,
      redirect: "manual" as const,
      timeoutMs: 5_000,
      maxResponseBytes: 65_536,
      signal: new AbortController().signal,
    };

    for (const url of [
      new URL("http://metadata.example.test/events/one"),
      new URL("https://metadata.example.test:8443/events/one"),
      new URL("https://user:pass@metadata.example.test/events/one"),
      new URL("https://metadata.example.test/events/one#fragment"),
      new URL("https://metadata.example.test/events/one?redirect=http://127.0.0.1"),
    ]) {
      await expect(provider.fetchOne(url, options)).rejects.toThrow();
    }
    expect(mocks.dnsLookup).not.toHaveBeenCalled();
    expect(mocks.httpsRequest).not.toHaveBeenCalled();
  });

  it("rejects compressed and oversized responses before returning a body", async () => {
    const provider = new NodeMetadataRefreshProvider();
    const options = {
      method: "GET" as const,
      redirect: "manual" as const,
      timeoutMs: 5_000,
      maxResponseBytes: 65_536,
      signal: new AbortController().signal,
    };

    configureHttpsResponse({
      headers: {
        "content-type": "application/json",
        "content-encoding": "gzip",
      },
      body: new TextEncoder().encode("{}"),
    });
    await expect(provider.fetchOne(
      new URL("https://metadata.example.test/events/one"),
      options,
    )).rejects.toThrow(/Compressed metadata responses/);

    vi.resetAllMocks();
    mocks.dnsLookup.mockResolvedValue([{ address: "8.8.8.8", family: 4 }]);
    configureHttpsResponse({
      headers: {
        "content-type": "application/json",
        "content-length": "65537",
      },
    });
    await expect(provider.fetchOne(
      new URL("https://metadata.example.test/events/one"),
      options,
    )).rejects.toThrow(/response-size limit/);
  });

  it("rejects a connected peer that differs from the DNS-pinned address", async () => {
    configureHttpsResponse({
      body: new TextEncoder().encode("{}"),
      remoteAddress: "1.1.1.1",
    });
    const provider = new NodeMetadataRefreshProvider();

    await expect(provider.fetchOne(
      new URL("https://metadata.example.test/events/one"),
      {
        method: "GET",
      redirect: "manual",
        timeoutMs: 5_000,
        maxResponseBytes: 65_536,
        signal: new AbortController().signal,
      },
    )).rejects.toThrow(/peer identity or pinned address/);
  });

  it("rejects every non-GET method before DNS or HTTPS", async () => {
    const provider = new NodeMetadataRefreshProvider();
    const url = new URL("https://metadata.example.test/events/one");
    const commonOptions = {
      redirect: "manual" as const,
      timeoutMs: 5_000,
      maxResponseBytes: 65_536,
      signal: new AbortController().signal,
    };

    for (const method of ["POST", "PUT", "PATCH", "DELETE", "HEAD", "OPTIONS", "CONNECT"]) {
      await expect(provider.fetchOne(
        url,
        { ...commonOptions, method } as unknown as Parameters<NodeMetadataRefreshProvider["fetchOne"]>[1],
      )).rejects.toThrow(/GET-only/);
    }

    expect(mocks.dnsLookup).not.toHaveBeenCalled();
    expect(mocks.httpsRequest).not.toHaveBeenCalled();
  });

  it("returns redirect metadata without following the redirect", async () => {
    configureHttpsResponse({
      status: 302,
      headers: {
        location: "https://cdn.example.test/event.json",
      },
    });
    const provider = new NodeMetadataRefreshProvider();
    const response = await provider.fetchOne(
      new URL("https://metadata.example.test/events/one"),
      {
        method: "GET",
      redirect: "manual",
        timeoutMs: 5_000,
        maxResponseBytes: 65_536,
        signal: new AbortController().signal,
      },
    );

    expect(response).toEqual({
      status: 302,
      location: "https://cdn.example.test/event.json",
    });
    expect(mocks.dnsLookup).toHaveBeenCalledTimes(1);
    expect(mocks.httpsRequest).toHaveBeenCalledTimes(1);
    expect((mocks.httpsRequest.mock.calls[0]![1] as RequestOptions).method).toBe("GET");
  });
});
