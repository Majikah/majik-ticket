import { describe, expect, it } from "vitest";
import { MajikHash, HASH_ALGORITHM_ID } from "@majikah/majik-signature";
import { createTicketDraft, buildCanonicalTicketPayloadBytes, buildCanonicalTicketPayloadDigest } from "../../../src/core/utils/builders.js";
import { MajikTicketFactory } from "../../../src/core/services/factory.js";
import { buildCanonicalTicketPayloadBytes as buildBytesDirect, buildCanonicalTicketPayloadDigest as buildDigestDirect } from "../../../src/core/protocol/v1/wire.js";
import { TicketProfileRegistry } from "../../../src/core/profiles/registry.js";
import { parseAuthorityId, parseAuthorityKeyId, parseIssuerId, parseSignerId, CryptoIdentifierProvider, UUIDv4Generator } from "../../../src/core/identity/ids.js";

const input = () => ({
  authorityId: parseAuthorityId("authority-1"),
  issuerId: parseIssuerId("issuer-1"),
  profile: { id: "event-entry" as const, version: 1 as const },
  profileData: {
    eventId: "123e4567-e89b-42d3-a456-426614174001" as never,
    scheduleRevisionAtIssue: 1,
  },
  validity: { expiresAt: "2027-04-01T18:00:00Z" },
  usage: { mode: "single" as const },
  signingPolicy: {
    authoritySignerId: parseSignerId("owner"),
    issuerSignerId: parseSignerId("issuer"),
    authorityKeyId: parseAuthorityKeyId("owner-key"),
    issuerKeyId: parseAuthorityKeyId("issuer-key"),
    roster: { version: "v1", digest: MajikHash.digest("roster", HASH_ALGORITHM_ID.SHA3_512) },
    requiredAlgorithms: ["classic:ed25519", "pq:ml-dsa-87"] as const,
    staff: { mode: "none" as const },
  },
});

const factoryOptions = () => ({
  identifiers: new CryptoIdentifierProvider(
    new UUIDv4Generator(() => new Uint8Array(16).fill(1)),
  ),
  clock: { now: () => new Date("2026-12-22T00:00:00.000Z") },
});

describe("curated utility draft builder", () => {
  it("produces the same draft as MajikTicketFactory with injected IDs and clock", () => {
    const draft = createTicketDraft(input(), factoryOptions());
    const direct = new MajikTicketFactory(factoryOptions()).createDraft(input());

    expect(draft.toSnapshot()).toEqual(direct.toSnapshot());
    expect(draft.ticketId).toBe("01010101-0101-4101-8101-010101010101");
    expect(draft.createdAt).toBe("2026-12-22T00:00:00.000Z");
  });

  it("honors an injected profile registry instead of silently using defaults", () => {
    expect(() => createTicketDraft(input(), { profiles: new TicketProfileRegistry() })).toThrow();
  });

  it("re-exports the existing canonical V1 payload functions without parallel implementations", () => {
    expect(buildCanonicalTicketPayloadBytes).toBe(buildBytesDirect);
    expect(buildCanonicalTicketPayloadDigest).toBe(buildDigestDirect);
  });
});
