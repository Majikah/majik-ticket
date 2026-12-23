import { describe, expect, it, vi } from "vitest";
import { HASH_ALGORITHM_ID, MajikHash } from "@majikah/majik-signature";
import { EventTicket } from "../../src/core/domain/ticket-document.js";
import type { EventMetadata, TicketDocumentData } from "../../src/core/domain/types.js";
import {
  parseAuthorityId,
  parseAuthorityKeyId,
  parseEventId,
  parseIssuerId,
  parseSignerId,
  parseTicketId,
} from "../../src/core/identity/ids.js";
import {
  MajikTicketMetadataRefreshService,
  type MetadataRefreshHttpResponse,
  type MetadataRefreshProvider,
} from "../../src/core/services/metadata-refresh.js";

const REFRESH_URL = "https://metadata.example.test/events/one";
const STARTS_AT = "2027-04-01T09:00:00.000Z";
const EXPIRES_AT = "2027-04-01T18:00:00.000Z";

function createDocument(metadata?: EventMetadata): EventTicket<EventMetadata> {
  const data: TicketDocumentData<"event-entry", EventMetadata> = {
    format: "MJKTIX",
    protocolVersion: 1,
    ticketId: parseTicketId("123e4567-e89b-42d3-a456-426614174000"),
    authorityId: parseAuthorityId("authority-1"),
    issuerId: parseIssuerId("issuer-1"),
    profile: { id: "event-entry", version: 1 },
    profileData: {
      eventId: parseEventId("123e4567-e89b-42d3-a456-426614174001"),
      scheduleRevisionAtIssue: 1,
    },
    validity: {
      issuedAt: "2027-04-01T08:00:00.000Z",
      expiresAt: EXPIRES_AT,
    },
    usage: { mode: "single" },
    signingPolicy: {
      authoritySignerId: parseSignerId("owner"),
      issuerSignerId: parseSignerId("issuer"),
      authorityKeyId: parseAuthorityKeyId("owner-key"),
      issuerKeyId: parseAuthorityKeyId("issuer-key"),
      roster: {
        version: "v1",
        digest: MajikHash.digest("metadata-refresh-roster", HASH_ALGORITHM_ID.SHA3_512),
      },
      requiredAlgorithms: ["classic:ed25519"],
      staff: { mode: "none" },
    },
    holderPolicy: { mode: "bearer", acceptance: "none" },
    extensions: [],
    transferPolicy: { mode: "non-transferable" },
    ...(metadata !== undefined ? { metadata } : {}),
  };
  return new EventTicket(data);
}

function cachedMetadata(): EventMetadata {
  return {
    name: "Original Event",
    startsAt: STARTS_AT,
    description: "Cached metadata remains available.",
    metadataRefreshUrl: REFRESH_URL,
  };
}

function jsonResponse(value: unknown): MetadataRefreshHttpResponse {
  return {
    status: 200,
    contentType: "application/json; charset=utf-8",
    body: new TextEncoder().encode(JSON.stringify(value)),
  };
}

function responseText(value: string, contentType = "application/json"): MetadataRefreshHttpResponse {
  return {
    status: 200,
    contentType,
    body: new TextEncoder().encode(value),
  };
}

function createHarness(options: {
  readonly fetchOne?: MetadataRefreshProvider["fetchOne"];
  readonly trustedOrigins?: readonly string[];
  readonly trustedAuthorityId?: string;
  readonly maxResponseBytes?: number;
  readonly maxRedirects?: number;
  readonly timeoutMs?: number;
} = {}) {
  const document = createDocument(cachedMetadata());
  const trustedOrigins = new Set(options.trustedOrigins ?? ["https://metadata.example.test"]);
  const trustedAuthorityId = options.trustedAuthorityId ?? document.authorityId;
  const trustResolver = {
    isMetadataOriginTrustedForAuthority: vi.fn(async (authorityId: string, url: string | URL) => {
      if (authorityId !== trustedAuthorityId) return false;
      const parsed = url instanceof URL ? url : new URL(url);
      return trustedOrigins.has(parsed.origin);
    }),
  };
  const defaultFetch: MetadataRefreshProvider["fetchOne"] = async () => jsonResponse({
    name: "Updated Event",
    startsAt: STARTS_AT,
    description: "Fresh display metadata.",
  });
  const provider: MetadataRefreshProvider = {
    fetchOne: vi.fn(options.fetchOne ?? defaultFetch),
  };
  const service = new MajikTicketMetadataRefreshService({
    provider,
    trustResolver,
    ...(options.maxResponseBytes !== undefined ? { maxResponseBytes: options.maxResponseBytes } : {}),
    ...(options.maxRedirects !== undefined ? { maxRedirects: options.maxRedirects } : {}),
    ...(options.timeoutMs !== undefined ? { timeoutMs: options.timeoutMs } : {}),
  });
  return { document, service, provider, trustResolver };
}

describe("MajikTicket metadata refresh service", () => {
  it("allows a bounded 25 MiB response limit and rejects anything larger", () => {
    const provider: MetadataRefreshProvider = {
      fetchOne: async () => jsonResponse({ name: "Unused", startsAt: STARTS_AT }),
    };
    const trustResolver = {
      isMetadataOriginTrustedForAuthority: async () => true,
    };

    expect(() => new MajikTicketMetadataRefreshService({
      provider,
      trustResolver,
      maxResponseBytes: 25 * 1024 * 1024,
    })).not.toThrow();
    expect(() => new MajikTicketMetadataRefreshService({
      provider,
      trustResolver,
      maxResponseBytes: 25 * 1024 * 1024 + 1,
    })).toThrow(/response limit must be between 1 and 26214400 bytes/);
  });

  it("explicitly refreshes from a trusted origin into a new immutable display-only snapshot", async () => {
    const h = createHarness();
    const result = await h.service.refresh(h.document);

    expect(result.status).toBe("updated");
    if (result.status !== "updated") return;
    expect(result.document).toBeInstanceOf(EventTicket);
    expect(result.document).not.toBe(h.document);
    expect(result.document.metadata).toMatchObject({
      name: "Updated Event",
      startsAt: STARTS_AT,
      description: "Fresh display metadata.",
      metadataRefreshUrl: REFRESH_URL,
    });
    expect(h.document.metadata).toEqual(cachedMetadata());
    expect(result.document.ticketId).toBe(h.document.ticketId);
    expect(result.document.profileData).toEqual(h.document.profileData);
    expect(result.document.validity).toEqual(h.document.validity);
    expect(result.document.usage).toEqual(h.document.usage);
    expect(result.document.signingPolicy).toEqual(h.document.signingPolicy);
    expect(result.document.holderPolicy).toEqual(h.document.holderPolicy);
    expect(result.document.proofs).toBe(h.document.proofs);
    expect(result.sourceUrl).toBe(REFRESH_URL);
    expect(result.resolvedUrl).toBe(REFRESH_URL);
    expect(result.redirectsFollowed).toBe(0);
    expect(h.trustResolver.isMetadataOriginTrustedForAuthority).toHaveBeenCalledWith(
      h.document.authorityId,
      new URL(REFRESH_URL),
    );
    expect(h.provider.fetchOne).toHaveBeenCalledWith(
      new URL(REFRESH_URL),
      expect.objectContaining({
        method: "GET",
        redirect: "manual",
        maxResponseBytes: 25 * 1024 * 1024,
        timeoutMs: 5_000,
        signal: expect.any(AbortSignal),
      }),
    );
  });

  it("parses refresh JSON bodies above the general V1 document JSON limit within the refresh bound", async () => {
    const paddedJson = " ".repeat(4_194_305) + JSON.stringify({
      name: "Updated After Large Response Padding",
      startsAt: STARTS_AT,
      description: "The response body is over the ordinary JSON document limit.",
    });
    const h = createHarness({
      fetchOne: async () => responseText(paddedJson),
    });

    const result = await h.service.refresh(h.document);
    expect(result.status).toBe("updated");
    if (result.status !== "updated") return;
    expect(result.document.metadata?.name).toBe("Updated After Large Response Padding");
  });

  it("freezes the service and captures provider and trust methods at construction", async () => {
    const h = createHarness();
    const originalFetch = h.provider.fetchOne;
    const originalTrust = h.trustResolver.isMetadataOriginTrustedForAuthority;

    expect(Object.isFrozen(h.service)).toBe(true);
    h.provider.fetchOne = vi.fn(async () => { throw new Error("replacement provider must not run"); });
    h.trustResolver.isMetadataOriginTrustedForAuthority = vi.fn(async () => false);

    const result = await h.service.refresh(h.document);
    expect(result.status).toBe("updated");
    expect(originalFetch).toHaveBeenCalledTimes(1);
    expect(originalTrust).toHaveBeenCalledTimes(1);
    expect(Object.isFrozen(result)).toBe(true);
    if (result.status === "updated") {
      expect(Object.isFrozen(result.document)).toBe(true);
      expect(Object.isFrozen(result.document.metadata)).toBe(true);
    }
  });

  it("does not fetch when the authority trust resolver does not authorize the source origin", async () => {
    const h = createHarness({ trustedOrigins: [] });
    const result = await h.service.refresh(h.document);

    expect(result).toMatchObject({ status: "unchanged", reason: "untrusted-origin" });
    expect(result.document).toBe(h.document);
    expect(h.provider.fetchOne).not.toHaveBeenCalled();
  });

  it("does not borrow another authority trust bundle's metadata-origin allowlist", async () => {
    const h = createHarness({ trustedAuthorityId: "another-authority" });
    const result = await h.service.refresh(h.document);

    expect(result).toMatchObject({ status: "unchanged", reason: "untrusted-origin" });
    expect(result.document).toBe(h.document);
    expect(h.trustResolver.isMetadataOriginTrustedForAuthority).toHaveBeenCalledWith(
      h.document.authorityId,
      new URL(REFRESH_URL),
    );
    expect(h.provider.fetchOne).not.toHaveBeenCalled();
  });

  it("rechecks the authority trust boundary before following a cross-origin redirect", async () => {
    const fetchOne: MetadataRefreshProvider["fetchOne"] = vi.fn(async () => ({
      status: 302,
      location: "https://other.example.test/event.json",
    }));
    const h = createHarness({ fetchOne });
    const result = await h.service.refresh(h.document);

    expect(result).toMatchObject({ status: "unchanged", reason: "untrusted-origin" });
    expect(result.document).toBe(h.document);
    expect(h.provider.fetchOne).toHaveBeenCalledTimes(1);
    expect(h.trustResolver.isMetadataOriginTrustedForAuthority).toHaveBeenNthCalledWith(
      2,
      h.document.authorityId,
      new URL("https://other.example.test/event.json"),
    );
  });

  it("follows a redirect only when each destination is independently trusted", async () => {
    const fetchOne: MetadataRefreshProvider["fetchOne"] = vi.fn()
      .mockResolvedValueOnce({
        status: 302,
        location: "https://cdn.example.test/events/one.json",
      })
      .mockResolvedValueOnce(jsonResponse({
        name: "Updated Through Trusted CDN",
        startsAt: STARTS_AT,
      }));
    const h = createHarness({
      fetchOne,
      trustedOrigins: [
        "https://metadata.example.test",
        "https://cdn.example.test",
      ],
    });
    const result = await h.service.refresh(h.document);

    expect(result.status).toBe("updated");
    if (result.status !== "updated") return;
    expect(result.redirectsFollowed).toBe(1);
    expect(result.resolvedUrl).toBe("https://cdn.example.test/events/one.json");
    expect(h.provider.fetchOne).toHaveBeenCalledTimes(2);
  });

  it("rejects insecure redirects and redirect loops without replacing cached metadata", async () => {
    const insecure = createHarness({
      fetchOne: async () => ({ status: 302, location: "http://metadata.example.test/event.json" }),
    });
    const insecureResult = await insecure.service.refresh(insecure.document);
    expect(insecureResult).toMatchObject({ status: "unchanged", reason: "redirect-invalid" });
    expect(insecureResult.document.metadata).toEqual(cachedMetadata());

    const loop = createHarness({
      fetchOne: async (url) => ({ status: 301, location: url.href }),
    });
    const loopResult = await loop.service.refresh(loop.document);
    expect(loopResult).toMatchObject({ status: "unchanged", reason: "redirect-loop" });
    expect(loopResult.document).toBe(loop.document);
  });

  it("rejects query-bearing and control-character redirect locations", async () => {
    const queryRedirect = createHarness({
      fetchOne: async () => ({
        status: 302,
        location: "https://cdn.example.test/events/one?next=https://attacker.example.test",
      }),
      trustedOrigins: ["https://metadata.example.test", "https://cdn.example.test"],
    });
    const queryResult = await queryRedirect.service.refresh(queryRedirect.document);
    expect(queryResult).toMatchObject({ status: "unchanged", reason: "redirect-invalid" });
    expect(queryRedirect.provider.fetchOne).toHaveBeenCalledTimes(1);

    const controlCharacterRedirect = createHarness({
      fetchOne: async () => ({
        status: 302,
        location: "https://cdn.example.test/events/one\nX-Injected: yes",
      }),
      trustedOrigins: ["https://metadata.example.test", "https://cdn.example.test"],
    });
    const controlResult = await controlCharacterRedirect.service.refresh(controlCharacterRedirect.document);
    expect(controlResult).toMatchObject({ status: "unchanged", reason: "redirect-invalid" });
    expect(controlCharacterRedirect.provider.fetchOne).toHaveBeenCalledTimes(1);
  });

  it("enforces the configured redirect ceiling", async () => {
    let sequence = 0;
    const h = createHarness({
      fetchOne: async () => ({
        status: 302,
        location: "https://metadata.example.test/redirect/" + (++sequence),
      }),
      maxRedirects: 1,
    });
    const result = await h.service.refresh(h.document);
    expect(result).toMatchObject({ status: "unchanged", reason: "redirect-limit" });
    expect(h.provider.fetchOne).toHaveBeenCalledTimes(2);
  });

  it("rejects non-JSON content types and oversized response bodies", async () => {
    const wrongType = createHarness({
      fetchOne: async () => responseText('{"name":"Updated","startsAt":"' + STARTS_AT + '"}', "text/html"),
    });
    const wrongTypeResult = await wrongType.service.refresh(wrongType.document);
    expect(wrongTypeResult).toMatchObject({ status: "unchanged", reason: "invalid-content-type" });

    const tooLarge = createHarness({
      fetchOne: async () => responseText('{"name":"Updated","startsAt":"' + STARTS_AT + '","description":"long"}'),
      maxResponseBytes: 8,
    });
    const tooLargeResult = await tooLarge.service.refresh(tooLarge.document);
    expect(tooLargeResult).toMatchObject({ status: "unchanged", reason: "response-too-large" });
  });

  it("rejects malformed UTF-8, duplicate JSON keys, and invalid metadata schemas", async () => {
    const invalidUtf8 = createHarness({
      fetchOne: async () => ({
        status: 200,
        contentType: "application/json",
        body: Uint8Array.of(0xff, 0xfe),
      }),
    });
    expect(await invalidUtf8.service.refresh(invalidUtf8.document)).toMatchObject({
      status: "unchanged",
      reason: "invalid-utf8",
    });

    const duplicateKeys = createHarness({
      fetchOne: async () => responseText(
        '{"name":"First","name":"Second","startsAt":"' + STARTS_AT + '"}',
      ),
    });
    expect(await duplicateKeys.service.refresh(duplicateKeys.document)).toMatchObject({
      status: "unchanged",
      reason: "invalid-json",
    });

    const invalidMetadata = createHarness({
      fetchOne: async () => jsonResponse({ name: "", startsAt: "not-a-timestamp" }),
    });
    expect(await invalidMetadata.service.refresh(invalidMetadata.document)).toMatchObject({
      status: "unchanged",
      reason: "invalid-metadata",
    });
    expect(invalidMetadata.document.metadata).toEqual(cachedMetadata());
  });

  it("rejects response fields that collide with ticket claims or security state", async () => {
    const h = createHarness({
      fetchOne: async () => jsonResponse({
        name: "Updated Event",
        startsAt: STARTS_AT,
        ticketId: "spoofed-ticket-id",
        authorityId: "attacker-authority",
        validity: { issuedAt: STARTS_AT, expiresAt: "2035-01-01T00:00:00.000Z" },
        usage: { mode: "unlimited" },
        profileData: { eventId: "spoofed-event-id" },
        status: "active",
        revoked: false,
      }),
    });
    const original = h.document;
    const result = await h.service.refresh(original);

    expect(result).toMatchObject({ status: "unchanged", reason: "invalid-metadata" });
    expect(result.document).toBe(original);
    expect(result.document.metadata).toEqual(cachedMetadata());
  });

  it("does not allow refreshed metadata to replace the endpoint hint", async () => {
    const h = createHarness({
      fetchOne: async () => jsonResponse({
        name: "Updated Event",
        startsAt: STARTS_AT,
        metadataRefreshUrl: "https://attacker.example.test/next",
      }),
    });
    const result = await h.service.refresh(h.document);
    expect(result).toMatchObject({ status: "unchanged", reason: "invalid-metadata" });
    expect(result.document).toBe(h.document);
  });

  it("times out while the authenticated origin resolver is stalled", async () => {
    const document = createDocument(cachedMetadata());
    const provider: MetadataRefreshProvider = {
      fetchOne: vi.fn(async () => jsonResponse({ name: "Should not fetch", startsAt: STARTS_AT })),
    };
    const service = new MajikTicketMetadataRefreshService({
      provider,
      trustResolver: {
        isMetadataOriginTrustedForAuthority: async () => new Promise<boolean>(() => undefined),
      },
      timeoutMs: 5,
    });

    const result = await service.refresh(document);
    expect(result).toMatchObject({ status: "unchanged", reason: "timeout" });
    expect(result.document).toBe(document);
    expect(provider.fetchOne).not.toHaveBeenCalled();
  });

  it("returns within the overall deadline when the provider never settles", async () => {
    const h = createHarness({
      fetchOne: async () => new Promise<MetadataRefreshHttpResponse>(() => undefined),
      timeoutMs: 5,
    });
    const result = await h.service.refresh(h.document);
    expect(result).toMatchObject({ status: "unchanged", reason: "timeout" });
    expect(result.document).toBe(h.document);
  });

  it("returns the original document when the provider fails or the caller aborts", async () => {
    const providerFailure = createHarness({
      fetchOne: async () => { throw new Error("transport failure"); },
    });
    const failed = await providerFailure.service.refresh(providerFailure.document);
    expect(failed).toMatchObject({ status: "unchanged", reason: "provider-error" });
    expect(failed.document).toBe(providerFailure.document);

    const controller = new AbortController();
    let markStarted!: () => void;
    const started = new Promise<void>((resolve) => { markStarted = resolve; });
    const blocked = createHarness({
      fetchOne: async (_url, options) => new Promise((_resolve, reject) => {
        options.signal.addEventListener("abort", () => reject(new Error("aborted")), { once: true });
        markStarted();
      }),
    });
    const pending = blocked.service.refresh(blocked.document, { signal: controller.signal });
    await started;
    controller.abort();
    const aborted = await pending;
    expect(aborted).toMatchObject({ status: "unchanged", reason: "aborted" });
    expect(aborted.document).toBe(blocked.document);
  });

  it("returns unchanged when the document has no refresh metadata", async () => {
    const noMetadata = createHarness();
    const withoutMetadata = createDocument();
    const missingMetadata = await noMetadata.service.refresh(withoutMetadata);
    expect(missingMetadata).toMatchObject({ status: "unchanged", reason: "missing-metadata" });

    const withoutUrl = createDocument({
      name: "Local Event",
      startsAt: STARTS_AT,
    });
    const missingUrl = await noMetadata.service.refresh(withoutUrl);
    expect(missingUrl).toMatchObject({ status: "unchanged", reason: "missing-refresh-url" });
    expect(noMetadata.provider.fetchOne).not.toHaveBeenCalled();
  });
});
