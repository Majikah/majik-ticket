import { describe, expect, it, vi } from "vitest";
import { MajikTicketRedeemer } from "../../src/services/redeemer.js";
import {
  parseTicketId,
  parseVerifierId,
  parseAuthorityId,
  parseIssuerId,
  parseAuthorityKeyId,
  parseSignerId,
  parseMajikKeyFingerprint,
} from "../../src/identity/ids.js";
import { HASH_ALGORITHM_ID, MajikHash } from "@majikah/majik-signature";
import { FinalizedTicket } from "../../src/domain/ticket-document.js";
import type { FinalizedTicketData } from "../../src/domain/types.js";
import { TicketRedemptionError } from "../../src/errors/errors.js";

const authorityFingerprint = parseMajikKeyFingerprint(
  btoa(String.fromCharCode(...new Uint8Array(32).fill(1))),
);
const issuerFingerprint = parseMajikKeyFingerprint(
  btoa(String.fromCharCode(...new Uint8Array(32).fill(2))),
);

const makeTicket = () => {
  const artifact = { provider: "@majikah/majik-signature" as const, version: 2, value: {} };
  const data: FinalizedTicketData<"queue"> = {
    format: "MJKTIX",
    protocolVersion: 1,
    ticketId: parseTicketId("123e4567-e89b-42d3-a456-426614174000"),
    authorityId: parseAuthorityId("authority"),
    issuerId: parseIssuerId("issuer"),
    profile: { id: "queue", version: 1 },
    profileData: { queueId: "q1", serviceId: "svc" },
    validity: { issuedAt: "2027-04-01T08:00:00Z", expiresAt: "2027-04-01T18:00:00Z" },
    usage: { mode: "single" },
    transferPolicy: { mode: "non-transferable" },
    signingPolicy: {
      authoritySignerId: parseSignerId("owner"),
      issuerSignerId: parseSignerId("issuer-signer"),
      authorityKeyId: parseAuthorityKeyId("owner-key"),
      issuerKeyId: parseAuthorityKeyId("issuer-key"),
      roster: { version: "v1", digest: MajikHash.digest("roster", HASH_ALGORITHM_ID.SHA3_512) },
      requiredAlgorithms: ["classic:ed25519", "pq:ml-dsa-87"],
      staff: { mode: "none" },
    },
    holderPolicy: { mode: "bearer", acceptance: "none" },
    extensions: [],
    proofs: {
      signatureEnvelope: artifact,
      envelopeSeal: artifact,
      signerProofs: [
        { signerId: parseSignerId("owner"), keyId: parseAuthorityKeyId("owner-key"), keyFingerprint: authorityFingerprint, role: "authority", purpose: "ticket-authority", algorithms: ["classic:ed25519", "pq:ml-dsa-87"] },
        { signerId: parseSignerId("issuer-signer"), keyId: parseAuthorityKeyId("issuer-key"), keyFingerprint: issuerFingerprint, role: "issuer", purpose: "ticket-issuer", algorithms: ["classic:ed25519", "pq:ml-dsa-87"] },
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
  return new FinalizedTicket(data);
};

describe("MajikTicketRedeemer", () => {
  it("requires a valid verification result for the same ticket before store access", async () => {
    const consume = vi.fn(async () => ({ status: "redeemed" as const, remainingUses: 0 }));
    const redeemer = new MajikTicketRedeemer({
      store: { consume },
      clock: { now: () => new Date("2027-04-01T09:00:00.000Z") },
      identifiers: { createEventId: () => "" as never, createTicketId: () => "" as never, createRedemptionId: () => "123e4567-e89b-42d3-a456-426614174001" as never },
    });
    const ticket = makeTicket();
    await expect(redeemer.redeem(ticket, {
      status: "invalid",
      eligible: false,
      ticketId: ticket.ticketId,
      verifiedAt: "2027-04-01T09:00:00Z",
      reasonCode: "INVALID_SIGNATURE",
      message: "invalid",
    }, parseVerifierId("scanner")) as never).rejects.toThrow(TicketRedemptionError);
    expect(consume).not.toHaveBeenCalled();
  });

  it("maps atomic store outcomes without claiming cross-device uniqueness", async () => {
    const redeemer = new MajikTicketRedeemer({
      store: { consume: async () => ({ status: "redeemed", remainingUses: 0 }) },
      clock: { now: () => new Date("2027-04-01T09:00:00.000Z") },
      identifiers: { createEventId: () => "" as never, createTicketId: () => "" as never, createRedemptionId: () => "123e4567-e89b-42d3-a456-426614174001" as never },
    });
    const ticket = makeTicket();
    const result = await redeemer.redeem(ticket, {
      status: "valid",
      eligible: true,
      ticketId: ticket.ticketId,
      verifiedAt: "2027-04-01T09:00:00Z",
      authorityTrusted: true,
      contextFreshness: "current",
      satisfiedPurposes: ["ticket-authority", "ticket-issuer"],
    }, parseVerifierId("scanner"));
    expect(result.status).toBe("redeemed");
    if (result.status === "redeemed") expect(result.remainingUses).toBe(0);
  });
});
