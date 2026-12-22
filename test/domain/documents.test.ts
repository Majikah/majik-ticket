import { describe, expect, it } from "vitest";
import { HASH_ALGORITHM_ID, MajikHash } from "@majikah/majik-signature";
import { parseAuthorityId, parseAuthorityKeyId, parseIssuerId, parseSignerId, parseTicketId, parseEventId, parseMajikKeyFingerprint } from "../../src/identity/ids.js";
import { EventTicket, FinalizedTicket, MajikTicketDocument } from "../../src/domain/ticket-document.js";
import type { TicketDocumentData, FinalizedTicketData } from "../../src/domain/types.js";

const authorityFingerprint = parseMajikKeyFingerprint(btoa(String.fromCharCode(...new Uint8Array(32).fill(1))));
const issuerFingerprint = parseMajikKeyFingerprint(btoa(String.fromCharCode(...new Uint8Array(32).fill(2))));

const baseData = (): TicketDocumentData<"event-entry"> => ({
  format: "MJKTIX",
  protocolVersion: 1,
  ticketId: parseTicketId("123e4567-e89b-42d3-a456-426614174000"),
  authorityId: parseAuthorityId("authority-1"),
  issuerId: parseIssuerId("issuer-1"),
  profile: { id: "event-entry", version: 1 },
  profileData: { eventId: parseEventId("123e4567-e89b-42d3-a456-426614174001"), scheduleRevisionAtIssue: 1 },
  validity: { issuedAt: "2027-04-01T08:00:00Z", expiresAt: "2027-04-01T18:00:00Z" },
  usage: { mode: "single" },
  transferPolicy: { mode: "non-transferable" },
  signingPolicy: {
    authoritySignerId: parseSignerId("owner"),
    issuerSignerId: parseSignerId("issuer"),
    authorityKeyId: parseAuthorityKeyId("owner-key"),
    issuerKeyId: parseAuthorityKeyId("issuer-key"),
    roster: { version: "v1", digest: MajikHash.digest("roster", HASH_ALGORITHM_ID.SHA3_512) },
    requiredAlgorithms: ["classic:ed25519", "pq:ml-dsa-87"],
    staff: { mode: "none" },
  },
  holderPolicy: { mode: "bearer", acceptance: "none" },
  extensions: [],
});

describe("ticket document value classes", () => {
  it("creates an unverified immutable common document", () => {
    const doc = new MajikTicketDocument(baseData());
    expect(doc.trustState).toBe("unverified");
    expect(Object.isFrozen(doc.toData())).toBe(true);
    expect(Object.isFrozen(doc.profileData)).toBe(true);
  });

  it("projects a document into its EventTicket subclass", () => {
    const event = new EventTicket(baseData());
    expect(event.eventId).toBe(baseData().profileData.eventId);
    expect(event.scheduleRevisionAtIssue).toBe(1);
  });

  it("rejects a profile subclass with the wrong profile identifier", () => {
    expect(() => new EventTicket({
      ...baseData(),
      profile: { id: "queue", version: 1 },
    } as never)).toThrow();
  });

  it("requires a proof bundle for structurally finalized documents", () => {
    const artifact = { provider: "@majikah/majik-signature" as const, version: 2, value: {} };
    const finalData: FinalizedTicketData<"event-entry"> = {
      ...baseData(),
      proofs: {
        signatureEnvelope: artifact,
        envelopeSeal: artifact,
        signerProofs: [
          { signerId: parseSignerId("owner"), keyId: parseAuthorityKeyId("owner-key"), keyFingerprint: authorityFingerprint, role: "authority", purpose: "ticket-authority", algorithms: ["classic:ed25519", "pq:ml-dsa-87"] },
          { signerId: parseSignerId("issuer"), keyId: parseAuthorityKeyId("issuer-key"), keyFingerprint: issuerFingerprint, role: "issuer", purpose: "ticket-issuer", algorithms: ["classic:ed25519", "pq:ml-dsa-87"] },
        ],
        finalizationAttestation: artifact,
        finalizationAttestationSigner: {
          signerId: parseSignerId("owner"),
          keyId: parseAuthorityKeyId("owner-key"),
          keyFingerprint: authorityFingerprint,
          algorithms: ["classic:ed25519", "pq:ml-dsa-87"],
        },
      },
    };
    expect(new FinalizedTicket(finalData).proofs.finalizationAttestation).toBe(artifact);
  });
});
