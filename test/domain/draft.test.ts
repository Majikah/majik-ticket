import { describe, expect, it } from "vitest";
import { MajikTicketFactory } from "../../src/services/factory.js";
import { parseAuthorityId, parseAuthorityKeyId, parseIssuerId, parseSignerId, UUIDv4Generator, CryptoIdentifierProvider } from "../../src/identity/ids.js";
import { MajikTicketValidationError } from "../../src/errors/errors.js";

const input = () => ({
  authorityId: parseAuthorityId("authority-1"),
  issuerId: parseIssuerId("issuer-1"),
  profile: { id: "event-entry" as const, version: 1 },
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
    roster: { version: "v1", digest: (awaitlessHash()) },
    requiredAlgorithms: ["classic:ed25519", "pq:ml-dsa-87"] as const,
    staff: { mode: "none" as const },
  },
});

function awaitlessHash() {
  // A real MajikHash instance is required by the public policy contract.
  return (globalThis as unknown as { __unused?: never }).__unused ?? createHash();
}
function createHash() {
  return requireMajikHash("roster");
}
function requireMajikHash(value: string) {
  // The constructor is exercised in the dedicated digest integration suite.
  return MajikHashForTest.digest(value);
}
import { MajikHash as MajikHashForTest } from "@majikah/majik-signature";

describe("MajikTicketFactory", () => {
  it("generates the ticket UUID before signing and normalizes defaults", () => {
    const factory = new MajikTicketFactory({
      identifiers: new CryptoIdentifierProvider(
        new UUIDv4Generator(() => new Uint8Array(16).fill(1)),
      ),
      clock: { now: () => new Date("2026-12-22T00:00:00.000Z") },
    });
    const draft = factory.createDraft(input());
    expect(draft.ticketId).toBe("01010101-0101-4101-8101-010101010101");
    expect(draft.holderPolicy).toEqual({ mode: "bearer", acceptance: "none" });
    expect(draft.createdAt).toBe("2026-12-22T00:00:00.000Z");
    expect(draft.toSnapshot().ticketId).toBe(draft.ticketId);
    expect(Object.isFrozen(draft.toSnapshot())).toBe(true);
  });

  it("rejects profile data that fails the registered profile validator", () => {
    const factory = new MajikTicketFactory({ clock: { now: () => new Date("2026-12-22T00:00:00.000Z") } });
    expect(() => factory.createDraft({
      ...input(),
      profileData: { eventId: "not-a-uuid", scheduleRevisionAtIssue: 1 } as never,
    })).toThrow();
  });

  it("rejects expiry before draft creation", () => {
    const factory = new MajikTicketFactory({ clock: { now: () => new Date("2027-04-02T00:00:00.000Z") } });
    expect(() => factory.createDraft(input())).toThrow(/later than the draft creation time/);
  });
});
