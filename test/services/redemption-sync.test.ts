import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import { KeyId, MajikKey } from "@majikah/majik-key";
import { HASH_ALGORITHM_ID, MajikHash } from "@majikah/majik-signature";
import { MajikKeyRedemptionReceiptSigner } from "../../src/adapters/majik-key-redemption-receipt-signer.js";
import type { TicketRedemptionReceipt, TicketRedemptionReceiptPayload } from "../../src/core/domain/redemption-receipt.js";
import { parseAuthorityId, parseAuthorityKeyId, parseRedemptionId, parseSignerId, parseTicketId, parseVerifierId } from "../../src/core/identity/ids.js";
import type { RedemptionReceiptSyncStore, RedemptionSyncTransport } from "../../src/core/ports/redemption-sync.js";
import { buildTicketRedemptionReceiptSigningBytes, parseTicketRedemptionReceipt, serializeTicketRedemptionReceipt } from "../../src/core/protocol/v1/redemption-receipt.js";
import { RedemptionSyncService } from "../../src/core/services/redemption-sync.js";

const PASSPHRASE = "MajikTicket-Redemption-Sync-Test-Only!";
const ALGORITHMS = [KeyId.ED25519, KeyId.ML_DSA_87] as const;
const AUTHORITY = parseAuthorityId("redemption-sync-authority");
const TICKET_ID = parseTicketId("123e4567-e89b-42d3-a456-426614174130");
let key: MajikKey | undefined;

beforeAll(async () => {
  const mnemonic = await MajikKey.generateMnemonic(128, "en");
  key = await MajikKey.create(mnemonic, PASSPHRASE, "MajikTicket sync test");
});

afterAll(() => key?.lock());

async function makeReceipt(ordinal: number, redemptionId: string, authorityId = AUTHORITY): Promise<Uint8Array> {
  const signer = new MajikKeyRedemptionReceiptSigner({
    key: key!,
    identity: {
      signerId: parseSignerId("sync-receipt-operator"),
      keyId: parseAuthorityKeyId("sync-receipt-key"),
      keyFingerprint: key!.fingerprint,
      algorithms: ALGORITHMS,
    },
  });
  const payload: TicketRedemptionReceiptPayload = Object.freeze({
    schema: "MJKTIX-REDEMPTION-RECEIPT",
    version: 1,
    authorityId,
    ticketId: TICKET_ID,
    ticketDigest: MajikHash.digest("sync-test-ticket-payload", HASH_ALGORITHM_ID.SHA3_512),
    redemptionId: parseRedemptionId(redemptionId),
    verifierId: parseVerifierId("sync-scanner"),
    ordinal,
    redeemedAt: ordinal === 1 ? "2026-12-23T09:00:00.000Z" : "2026-12-23T09:01:00.000Z",
    usage: { mode: "limited" as const, maxRedemptions: 2 },
    validity: { issuedAt: "2026-12-23T08:00:00.000Z", expiresAt: "2026-12-23T18:00:00.000Z" },
    signer: signer.identity,
  });
  const signature = await signer.sign({ purpose: "ticket-redemption-receipt", payload: buildTicketRedemptionReceiptSigningBytes(payload), timestamp: payload.redeemedAt, requiredAlgorithms: ALGORITHMS });
  return serializeTicketRedemptionReceipt(Object.freeze({ payload, signature } satisfies TicketRedemptionReceipt));
}

function createStore(initial: readonly Uint8Array[] = []) {
  const receipts = new Map<string, Uint8Array>();
  for (const bytes of initial) { const parsed = parseTicketRedemptionReceipt(bytes); receipts.set(parsed.payload.redemptionId, Uint8Array.from(bytes)); }
  const store: RedemptionReceiptSyncStore = {
    listReceipts: async () => [...receipts.values()].map((bytes) => Uint8Array.from(bytes)),
    importReceipt: async (input, options) => {
      const bytes = input instanceof Uint8Array ? Uint8Array.from(input) : new Uint8Array(input.slice(0));
      const receipt = parseTicketRedemptionReceipt(bytes);
      if (!await options.verifyReceipt(receipt) || !await options.verifyTicketBinding(receipt)) return { status: "conflict", redemptionId: receipt.payload.redemptionId, reason: "receipt verification rejected" };
      const prior = receipts.get(receipt.payload.redemptionId);
      if (prior) {
        const exact = prior.byteLength === bytes.byteLength && prior.every((byte, index) => byte === bytes[index]);
        return exact ? { status: "already-present", redemptionId: receipt.payload.redemptionId, ordinal: receipt.payload.ordinal } : { status: "conflict", redemptionId: receipt.payload.redemptionId, reason: "redemption ID collision" };
      }
      receipts.set(receipt.payload.redemptionId, bytes);
      return { status: "imported", redemptionId: receipt.payload.redemptionId, ordinal: receipt.payload.ordinal };
    },
  };
  return { store, receipts };
}

function createTransport(remote: readonly Uint8Array[]) {
  const transport: RedemptionSyncTransport = {
    peerId: "trusted-peer-west",
    pull: vi.fn(async (_request: { readonly authorityIds: readonly string[]; readonly afterCursor?: string; readonly limit: number }) => ({ receipts: remote.map((bytes) => Uint8Array.from(bytes)), nextCursor: "cursor-2" })),
    push: vi.fn(async (request: { readonly authorityIds: readonly string[]; readonly receipts: readonly Uint8Array[] }) => ({ acceptedReceiptDigests: request.receipts.map((_bytes, index) => "accepted-" + index), rejected: [] })),
  };
  return transport;
}

describe("RedemptionSyncService", () => {
  it("imports verified remote history, then pushes the reconciled local history", async () => {
    const remoteReceipt = await makeReceipt(1, "123e4567-e89b-42d3-a456-426614174131");
    const { store, receipts } = createStore();
    const transport = createTransport([remoteReceipt]);
    const verifyReceipt = vi.fn(async () => true);
    const verifyTicketBinding = vi.fn(async () => true);
    const service = new RedemptionSyncService({ store, transport, verifyReceipt, verifyTicketBinding });
    const result = await service.synchronize({ authorityIds: [AUTHORITY] });
    expect(result).toMatchObject({ status: "synchronized", peerId: "trusted-peer-west", pulled: 1, imported: 1, alreadyPresent: 0, pushed: 1, nextCursor: "cursor-2" });
    expect(receipts.size).toBe(1);
    expect(transport.pull).toHaveBeenCalledWith({ authorityIds: [AUTHORITY], limit: 500 });
    expect(transport.push).toHaveBeenCalledTimes(1);
    expect(verifyReceipt).toHaveBeenCalledTimes(2);
    expect(verifyTicketBinding).toHaveBeenCalledTimes(2);
  });

  it("does not import or push when two disconnected peers claim the same ordinal", async () => {
    const local = await makeReceipt(1, "123e4567-e89b-42d3-a456-426614174132");
    const remote = await makeReceipt(1, "123e4567-e89b-42d3-a456-426614174133");
    const { store } = createStore([local]);
    const transport = createTransport([remote]);
    const importReceipt = vi.spyOn(store, "importReceipt");
    const service = new RedemptionSyncService({ store, transport, verifyReceipt: async () => true, verifyTicketBinding: async () => true });
    const result = await service.synchronize({ authorityIds: [AUTHORITY] });
    expect(result.status).toBe("conflict");
    expect(result.conflicts.some((conflict) => conflict.code === "ORDINAL_COLLISION")).toBe(true);
    expect(importReceipt).not.toHaveBeenCalled();
    expect(transport.push).not.toHaveBeenCalled();
  });

  it("rejects a remote receipt outside the requested authority scope before importing it", async () => {
    const remote = await makeReceipt(1, "123e4567-e89b-42d3-a456-426614174134", parseAuthorityId("another-authority"));
    const { store } = createStore();
    const transport = createTransport([remote]);
    const importReceipt = vi.spyOn(store, "importReceipt");
    const service = new RedemptionSyncService({ store, transport, verifyReceipt: async () => true, verifyTicketBinding: async () => true });
    await expect(service.synchronize({ authorityIds: [AUTHORITY] })).rejects.toThrow(/outside the requested authority scope/);
    expect(importReceipt).not.toHaveBeenCalled();
    expect(transport.push).not.toHaveBeenCalled();
  });

  it("rejects an oversized remote batch before reconciliation or storage changes", async () => {
    const one = await makeReceipt(1, "123e4567-e89b-42d3-a456-426614174135");
    const two = await makeReceipt(2, "123e4567-e89b-42d3-a456-426614174136");
    const { store, receipts } = createStore();
    const transport = createTransport([one, two]);
    const service = new RedemptionSyncService({ store, transport, maxBatchSize: 1, verifyReceipt: async () => true, verifyTicketBinding: async () => true });
    await expect(service.synchronize({ authorityIds: [AUTHORITY] })).rejects.toThrow(/oversized receipt batch/);
    expect(receipts.size).toBe(0);
    expect(transport.push).not.toHaveBeenCalled();
  });

  it("rejects duplicate authority scopes before contacting the peer", async () => {
    const { store } = createStore();
    const transport = createTransport([]);
    const service = new RedemptionSyncService({ store, transport, verifyReceipt: async () => true, verifyTicketBinding: async () => true });
    await expect(service.synchronize({ authorityIds: [AUTHORITY, AUTHORITY] })).rejects.toThrow(/unique, bounded set/);
    expect(transport.pull).not.toHaveBeenCalled();
  });
});