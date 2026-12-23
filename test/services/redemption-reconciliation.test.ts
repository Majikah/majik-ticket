import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { KeyId, MajikKey } from "@majikah/majik-key";
import { MajikHash, HASH_ALGORITHM_ID } from "@majikah/majik-signature";
import { MajikKeyRedemptionReceiptSigner } from "../../src/adapters/majik-key-redemption-receipt-signer.js";
import type { TicketRedemptionReceipt, TicketRedemptionReceiptPayload } from "../../src/core/domain/redemption-receipt.js";
import { parseAuthorityId, parseAuthorityKeyId, parseRedemptionId, parseSignerId, parseTicketId, parseVerifierId } from "../../src/core/identity/ids.js";
import { buildTicketRedemptionReceiptSigningBytes, serializeTicketRedemptionReceipt } from "../../src/core/protocol/v1/redemption-receipt.js";
import { reconcileRedemptionReceipts } from "../../src/core/services/redemption-reconciliation.js";

const PASSPHRASE = "MajikTicket-Reconciliation-Test!";
const ALGORITHMS = [KeyId.ED25519, KeyId.ML_DSA_87] as const;
let key: MajikKey | undefined;

beforeAll(async () => {
  const mnemonic = await MajikKey.generateMnemonic(128, "en");
  key = await MajikKey.create(mnemonic, PASSPHRASE, "MajikTicket reconciliation test");
});

afterAll(() => key?.lock());

async function makeReceipt(ordinal: number, redemptionId: string): Promise<TicketRedemptionReceipt> {
  const signer = new MajikKeyRedemptionReceiptSigner({
    key: key!,
    identity: {
      signerId: parseSignerId("local-redemption-operator"),
      keyId: parseAuthorityKeyId("local-redemption-key"),
      keyFingerprint: key!.fingerprint,
      algorithms: ALGORITHMS,
    },
  });
  const payload: TicketRedemptionReceiptPayload = Object.freeze({
    schema: "MJKTIX-REDEMPTION-RECEIPT",
    version: 1,
    authorityId: parseAuthorityId("reconciliation-authority"),
    ticketId: parseTicketId("123e4567-e89b-42d3-a456-426614174020"),
    ticketDigest: MajikHash.digest("canonical ticket payload", HASH_ALGORITHM_ID.SHA3_512),
    redemptionId: parseRedemptionId(redemptionId),
    verifierId: parseVerifierId("scanner-west"),
    ordinal,
    redeemedAt: ordinal === 1 ? "2026-12-03T09:00:00.000Z" : "2026-12-03T09:01:00.000Z",
    usage: { mode: "limited" as const, maxRedemptions: 2 },
    validity: {
      issuedAt: "2026-12-03T08:00:00.000Z",
      expiresAt: "2026-12-03T18:00:00.000Z",
    },
    signer: signer.identity,
  });
  const signature = await signer.sign({
    purpose: "ticket-redemption-receipt",
    payload: buildTicketRedemptionReceiptSigningBytes(payload),
    timestamp: payload.redeemedAt,
    requiredAlgorithms: ALGORITHMS,
  });
  return Object.freeze({ payload, signature });
}

describe("reconcileRedemptionReceipts", () => {
  it("collapses exact duplicates and preserves sequential committed ordinals", async () => {
    const first = await makeReceipt(1, "123e4567-e89b-42d3-a456-426614174021");
    const second = await makeReceipt(2, "123e4567-e89b-42d3-a456-426614174022");
    const firstBytes = serializeTicketRedemptionReceipt(first);
    const secondBytes = serializeTicketRedemptionReceipt(second);

    const result = await reconcileRedemptionReceipts([firstBytes, firstBytes, secondBytes], {
      verifyReceipt: async () => true,
      verifyTicketBinding: async () => true,
    });

    expect(result.status).toBe("merged");
    expect(result.receipts).toHaveLength(2);
    expect(result.duplicateCount).toBe(1);
    expect(result.receipts.map((receipt) => receipt.payload.ordinal)).toEqual([1, 2]);
  });

  it("reports an ordinal collision instead of selecting a winner", async () => {
    const first = await makeReceipt(1, "123e4567-e89b-42d3-a456-426614174023");
    const second = await makeReceipt(1, "123e4567-e89b-42d3-a456-426614174024");

    const result = await reconcileRedemptionReceipts([
      serializeTicketRedemptionReceipt(first),
      serializeTicketRedemptionReceipt(second),
    ], {
      verifyReceipt: async () => true,
      verifyTicketBinding: async () => true,
    });

    expect(result.status).toBe("conflict");
    expect(result.conflicts.some((entry) => entry.code === "ORDINAL_COLLISION")).toBe(true);
    expect(result.receipts).toHaveLength(2);
  });

  it("fails closed when either receipt trust or original-ticket binding is rejected", async () => {
    const receipt = await makeReceipt(1, "123e4567-e89b-42d3-a456-426614174025");
    const bytes = serializeTicketRedemptionReceipt(receipt);

    const result = await reconcileRedemptionReceipts([bytes], {
      verifyReceipt: async () => true,
      verifyTicketBinding: async () => false,
    });

    expect(result.status).toBe("conflict");
    expect(result.conflicts[0]?.code).toBe("INVALID_RECEIPT");
  });
});
