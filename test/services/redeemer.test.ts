import { describe, expect, it, vi } from "vitest";
import { MajikTicketRedeemer } from "../../src/core/services/redeemer.js";
import {
  parseTicketId,
  parseVerifierId,
  parseAuthorityId,
  parseIssuerId,
  parseAuthorityKeyId,
  parseSignerId,
  parseMajikKeyFingerprint,
} from "../../src/core/identity/ids.js";
import { HASH_ALGORITHM_ID, MajikHash } from "@majikah/majik-signature";
import { FinalizedTicket } from "../../src/core/domain/ticket-document.js";
import type { FinalizedTicketData } from "../../src/core/domain/types.js";
import { TicketRedemptionError, MAJIK_TICKET_ERROR } from "../../src/core/errors/errors.js";
import { buildCanonicalTicketPayloadDigest } from "../../src/core/protocol/v1/wire.js";
import type { RedemptionConsumeRequest, RedemptionReceiptFactory } from "../../src/core/ports/redemption-store.js";

const authorityFingerprint = parseMajikKeyFingerprint(
  btoa(String.fromCharCode(...new Uint8Array(32).fill(1))),
);
const issuerFingerprint = parseMajikKeyFingerprint(
  btoa(String.fromCharCode(...new Uint8Array(32).fill(2))),
);

const receiptSigner = {
  identity: {
    signerId: parseSignerId("receipt-operator"),
    keyId: parseAuthorityKeyId("receipt-operator-key"),
    keyFingerprint: authorityFingerprint,
    algorithms: ["classic:ed25519", "pq:ml-dsa-87"] as const,
  },
  sign: async () => ({
    provider: "@majikah/majik-signature" as const,
    version: 2,
    value: Uint8Array.of(1),
  }),
};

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
    validity: { issuedAt: "2027-04-01T08:00:00.000Z", expiresAt: "2027-04-01T18:00:00.000Z" },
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
    const consume = vi.fn(async (_request: RedemptionConsumeRequest, createReceipt: RedemptionReceiptFactory) => ({
      status: "redeemed" as const,
      ordinal: 1,
      remainingUses: 0,
      replayed: false,
      receipt: await createReceipt({ ordinal: 1, remainingUses: 0 }),
    }));
    const redeemer = new MajikTicketRedeemer({
      receiptSigner,
      store: { consume },
      clock: { now: () => new Date("2027-04-01T09:00:00.000Z") },
      identifiers: { createEventId: () => "" as never, createTicketId: () => "" as never, createRedemptionId: () => "123e4567-e89b-42d3-a456-426614174001" as never },
    });
    const ticket = makeTicket();
    await expect(redeemer.redeem(ticket, {
      status: "invalid",
      eligible: false,
      ticketId: ticket.ticketId,
      verifiedAt: "2027-04-01T09:00:00.000Z",
      reasonCode: "INVALID_SIGNATURE",
      message: "invalid",
    } as never, parseVerifierId("scanner"))).rejects.toThrow(TicketRedemptionError);
    expect(consume).not.toHaveBeenCalled();
  });

  it("maps atomic store outcomes without claiming cross-device uniqueness", async () => {
    const redeemer = new MajikTicketRedeemer({
      receiptSigner,
      store: {
        consume: async (_request: RedemptionConsumeRequest, createReceipt: RedemptionReceiptFactory) => ({
          status: "redeemed",
          ordinal: 1,
          remainingUses: 0,
          replayed: false,
          receipt: await createReceipt({ ordinal: 1, remainingUses: 0 }),
        }),
      },
      clock: { now: () => new Date("2027-04-01T09:00:00.000Z") },
      identifiers: { createEventId: () => "" as never, createTicketId: () => "" as never, createRedemptionId: () => "123e4567-e89b-42d3-a456-426614174001" as never },
    });
    const ticket = makeTicket();
    const result = await redeemer.redeem(ticket, {
      status: "valid",
      eligible: true,
      ticketId: ticket.ticketId,
      payloadDigest: buildCanonicalTicketPayloadDigest(ticket.toData()),
      verifiedAt: "2027-04-01T09:00:00.000Z",
      authorityTrusted: true,
      contextFreshness: "current",
      satisfiedPurposes: ["ticket-authority", "ticket-issuer"],
    }, parseVerifierId("scanner"));
    expect(result).toMatchObject({ status: "redeemed", ordinal: 1, replayed: false });
    if (result.status === "redeemed") {
      expect(result.remainingUses).toBe(0);
      expect(result.ticketDigest.equals(buildCanonicalTicketPayloadDigest(ticket.toData()))).toBe(true);
    }
  });
  it("rejects a valid result whose canonical payload digest belongs to different claims", async () => {
    const consume = vi.fn(async (_request: RedemptionConsumeRequest, createReceipt: RedemptionReceiptFactory) => ({
      status: "redeemed" as const,
      ordinal: 1,
      remainingUses: 0,
      replayed: false,
      receipt: await createReceipt({ ordinal: 1, remainingUses: 0 }),
    }));
    const redeemer = new MajikTicketRedeemer({
      receiptSigner,
      store: { consume },
      clock: { now: () => new Date("2027-04-01T09:00:00.000Z") },
      identifiers: {
        createEventId: () => "" as never,
        createTicketId: () => "" as never,
        createRedemptionId: () => "123e4567-e89b-42d3-a456-426614174011" as never,
      },
    });
    const ticket = makeTicket();
    await expect(redeemer.redeem(ticket, {
      status: "valid", eligible: true, ticketId: ticket.ticketId,
      payloadDigest: MajikHash.digest("different ticket claims", HASH_ALGORITHM_ID.SHA3_512),
      verifiedAt: "2027-04-01T09:00:00.000Z", authorityTrusted: true,
      contextFreshness: "current", satisfiedPurposes: ["ticket-authority", "ticket-issuer"],
    }, parseVerifierId("scanner"))).rejects.toMatchObject({
      code: MAJIK_TICKET_ERROR.REDEMPTION_NOT_AUTHORIZED,
    });
    expect(consume).not.toHaveBeenCalled();
  });

  it("supports exact retries through a persisted redemption attempt", async () => {
    const requests: import("../../src/core/ports/redemption-store.js").RedemptionConsumeRequest[] = [];
    const redeemer = new MajikTicketRedeemer({
      receiptSigner,
      store: {
        consume: async (request: RedemptionConsumeRequest, createReceipt: RedemptionReceiptFactory) => {
          requests.push(request);
          const receipt = await createReceipt({ ordinal: 1, remainingUses: 0 });
          return { status: "redeemed", ordinal: 1, remainingUses: 0, replayed: requests.length > 1, receipt };
        },
      },
      clock: { now: () => new Date("2027-04-01T09:00:00.000Z") },
      identifiers: {
        createEventId: () => "" as never,
        createTicketId: () => "" as never,
        createRedemptionId: () => "123e4567-e89b-42d3-a456-426614174012" as never,
      },
    });
    const ticket = makeTicket();
    const verification = {
      status: "valid" as const, eligible: true as const, ticketId: ticket.ticketId,
      payloadDigest: buildCanonicalTicketPayloadDigest(ticket.toData()),
      verifiedAt: "2027-04-01T09:00:00.000Z", authorityTrusted: true as const,
      contextFreshness: "current" as const, satisfiedPurposes: ["ticket-authority", "ticket-issuer"],
    };
    const attempt = redeemer.createAttempt();
    const first = await redeemer.redeem(ticket, verification, parseVerifierId("scanner"), attempt);
    const retry = await redeemer.redeem(ticket, verification, parseVerifierId("scanner"), attempt);
    expect(first).toMatchObject({ status: "redeemed", replayed: false, ordinal: 1 });
    expect(retry).toMatchObject({ status: "redeemed", replayed: true, ordinal: 1 });
    expect(requests).toHaveLength(2);
    expect(requests[0]).toEqual(requests[1]);
    expect(requests[0]).toMatchObject({
      authorityId: ticket.authorityId, ticketId: ticket.ticketId, redeemedAt: attempt.redeemedAt,
    });
  });

  it("delegates the exact expiry boundary to the atomic store check", async () => {
    const consume = vi.fn(async () => {
      throw new TicketRedemptionError("Ticket expired at consume time.", MAJIK_TICKET_ERROR.TICKET_EXPIRED);
    });
    const ticket = makeTicket();
    const redeemer = new MajikTicketRedeemer({
      receiptSigner,
      store: { consume },
      clock: { now: () => new Date("2027-04-01T18:00:00.000Z") },
      identifiers: {
        createEventId: () => "" as never,
        createTicketId: () => "" as never,
        createRedemptionId: () => "123e4567-e89b-42d3-a456-426614174013" as never,
      },
    });
    await expect(redeemer.redeem(ticket, {
      status: "valid", eligible: true, ticketId: ticket.ticketId,
      payloadDigest: buildCanonicalTicketPayloadDigest(ticket.toData()),
      verifiedAt: "2027-04-01T17:59:59.000Z", authorityTrusted: true,
      contextFreshness: "current", satisfiedPurposes: ["ticket-authority", "ticket-issuer"],
    }, parseVerifierId("scanner"))).rejects.toMatchObject({
      code: MAJIK_TICKET_ERROR.TICKET_EXPIRED,
    });
    expect(consume).toHaveBeenCalledTimes(1);
    expect(consume).toHaveBeenCalledWith(
      expect.objectContaining({
        redeemedAt: "2027-04-01T18:00:00.000Z",
        checkedAt: "2027-04-01T18:00:00.000Z",
      }),
      expect.any(Function),
    );
  });

  it("surfaces redemption-ID reuse with different request content as a conflict", async () => {
    const redeemer = new MajikTicketRedeemer({
      receiptSigner,
      store: {
        consume: async () => ({ status: "conflict", reason: "The redemption ID is already bound to a different request." }),
      },
      clock: { now: () => new Date("2027-04-01T09:00:00.000Z") },
      identifiers: {
        createEventId: () => "" as never,
        createTicketId: () => "" as never,
        createRedemptionId: () => "123e4567-e89b-42d3-a456-426614174014" as never,
      },
    });
    const ticket = makeTicket();
    const result = await redeemer.redeem(ticket, {
      status: "valid", eligible: true, ticketId: ticket.ticketId,
      payloadDigest: buildCanonicalTicketPayloadDigest(ticket.toData()),
      verifiedAt: "2027-04-01T09:00:00.000Z", authorityTrusted: true,
      contextFreshness: "current", satisfiedPurposes: ["ticket-authority", "ticket-issuer"],
    }, parseVerifierId("scanner"));
    expect(result).toMatchObject({
      status: "conflict",
      ticketId: ticket.ticketId,
      reasonCode: MAJIK_TICKET_ERROR.REDEMPTION_ID_CONFLICT,
    });
  });

  it("allows the store to replay an already committed attempt after ticket expiry", async () => {
    const consume = vi.fn(async (_request: RedemptionConsumeRequest, createReceipt: RedemptionReceiptFactory) => ({
      status: "redeemed" as const,
      ordinal: 1,
      remainingUses: 0,
      replayed: true,
      receipt: await createReceipt({ ordinal: 1, remainingUses: 0 }),
    }));
    const ticket = makeTicket();
    const redeemer = new MajikTicketRedeemer({
      receiptSigner,
      store: { consume },
      clock: { now: () => new Date("2027-04-01T18:01:00.000Z") },
      identifiers: {
        createEventId: () => "" as never,
        createTicketId: () => "" as never,
        createRedemptionId: () => "123e4567-e89b-42d3-a456-426614174015" as never,
      },
    });
    const attempt = {
      redemptionId: "123e4567-e89b-42d3-a456-426614174016" as never,
      redeemedAt: "2027-04-01T17:59:00.000Z",
    };
    const result = await redeemer.redeem(ticket, {
      status: "valid", eligible: true, ticketId: ticket.ticketId,
      payloadDigest: buildCanonicalTicketPayloadDigest(ticket.toData()),
      verifiedAt: "2027-04-01T17:58:00.000Z", authorityTrusted: true,
      contextFreshness: "current", satisfiedPurposes: ["ticket-authority", "ticket-issuer"],
    }, parseVerifierId("scanner"), attempt);
    expect(result).toMatchObject({ status: "redeemed", replayed: true, ordinal: 1 });
    expect(consume).toHaveBeenCalledWith(
      expect.objectContaining({
        redeemedAt: attempt.redeemedAt,
        checkedAt: "2027-04-01T18:01:00.000Z",
      }),
      expect.any(Function),
    );
  });

});
