import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import { mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { KeyId, MajikKey } from "@majikah/majik-key";
import { HASH_ALGORITHM_ID, MajikHash } from "@majikah/majik-signature";
import { FileRedemptionStore } from "../../src/adapters/file-redemption-store.js";
import { MajikKeyRedemptionReceiptSigner } from "../../src/adapters/majik-key-redemption-receipt-signer.js";
import type { RedemptionConsumeRequest, RedemptionReceiptFactory } from "../../src/core/ports/redemption-store.js";
import type { TicketRedemptionReceipt } from "../../src/core/domain/redemption-receipt.js";
import {
  TICKET_REDEMPTION_RECEIPT_SCHEMA,
  TICKET_REDEMPTION_RECEIPT_VERSION,
  TICKET_REDEMPTION_RECEIPT_PURPOSE,
} from "../../src/core/domain/redemption-receipt.js";
import { buildTicketRedemptionReceiptSigningBytes } from "../../src/core/protocol/v1/redemption-receipt.js";
import {
  parseAuthorityId,
  parseAuthorityKeyId,
  parseRedemptionId,
  parseSignerId,
  parseTicketId,
  parseVerifierId,
} from "../../src/core/identity/ids.js";
import { TicketRedemptionError, MAJIK_TICKET_ERROR } from "../../src/core/errors/errors.js";

const AUTHORITY_ID = parseAuthorityId("file-store-authority");
const VERIFIER_ID = parseVerifierId("file-store-scanner");
const SIGNER_ID = parseSignerId("file-store-receipt-signer");
const KEY_ID = parseAuthorityKeyId("file-store-receipt-key");
const TICKET_ID = parseTicketId("123e4567-e89b-42d3-a456-426614174100");
const TICKET_DIGEST = MajikHash.digest("file-store-ticket-payload", HASH_ALGORITHM_ID.SHA3_512);
const VALIDITY = Object.freeze({
  issuedAt: "2027-01-01T00:00:00.000Z",
  notBefore: "2027-03-01T00:00:00.000Z",
  expiresAt: "2028-01-01T00:00:00.000Z",
});
const USAGE = Object.freeze({ mode: "limited" as const, maxRedemptions: 3 });
const REDEEMED_AT = "2027-04-01T09:00:00.000Z";

let root: string;
let key: MajikKey | undefined;
let signer: MajikKeyRedemptionReceiptSigner;

beforeAll(async () => {
  root = await mkdtemp(join(tmpdir(), "majikticket-redemption-"));
  const mnemonic = await MajikKey.generateMnemonic(128, "en");
  key = await MajikKey.create(mnemonic, "FileStore-Test-Only!", "File store receipt signer");
  signer = new MajikKeyRedemptionReceiptSigner({
    key,
    identity: {
      signerId: SIGNER_ID,
      keyId: KEY_ID,
      keyFingerprint: key.fingerprint,
      algorithms: [KeyId.ED25519, KeyId.ML_DSA_87],
    },
  });
});

afterAll(async () => {
  key?.lock();
  await rm(root, { recursive: true, force: true });
});

function makeRequest(
  redemptionId: string,
  overrides: Partial<RedemptionConsumeRequest> = {},
): RedemptionConsumeRequest {
  return {
    authorityId: AUTHORITY_ID,
    ticketId: TICKET_ID,
    ticketDigest: TICKET_DIGEST,
    redemptionId: parseRedemptionId(redemptionId),
    verifierId: VERIFIER_ID,
    usage: USAGE,
    validity: VALIDITY,
    redeemedAt: REDEEMED_AT,
    checkedAt: REDEEMED_AT,
    ...overrides,
  };
}

async function makeReceipt(
  request: RedemptionConsumeRequest,
  ordinal: number,
  remainingUses: number | null,
): Promise<TicketRedemptionReceipt> {
  const payload = Object.freeze({
    schema: TICKET_REDEMPTION_RECEIPT_SCHEMA,
    version: TICKET_REDEMPTION_RECEIPT_VERSION,
    authorityId: request.authorityId,
    ticketId: request.ticketId,
    ticketDigest: request.ticketDigest,
    redemptionId: request.redemptionId,
    verifierId: request.verifierId,
    ordinal,
    redeemedAt: request.redeemedAt,
    usage: request.usage,
    validity: request.validity,
    signer: signer.identity,
  });
  const signature = await signer.sign({
    purpose: TICKET_REDEMPTION_RECEIPT_PURPOSE,
    payload: buildTicketRedemptionReceiptSigningBytes(payload),
    timestamp: request.redeemedAt,
    requiredAlgorithms: signer.identity.algorithms,
  });
  return Object.freeze({ payload, signature });
}

function receiptFactory(request: RedemptionConsumeRequest): RedemptionReceiptFactory {
  return async ({ ordinal, remainingUses }) => makeReceipt(request, ordinal, remainingUses);
}

function id(index: number): string {
  return "123e4567-e89b-42d3-a456-" + index.toString(16).padStart(12, "0");
}

describe("FileRedemptionStore", () => {
  it("serializes concurrent limited-use redemptions and never exceeds the signed allowance", async () => {
    const store = new FileRedemptionStore({ filePath: join(root, "concurrent.ledger") });
    await store.initialize();
    const results = await Promise.all(
      Array.from({ length: 7 }, (_, index) => {
        const request = makeRequest(id(200 + index));
        return store.consume(request, receiptFactory(request));
      }),
    );
    expect(results.filter((result) => result.status === "redeemed")).toHaveLength(3);
    expect(results.filter((result) => result.status === "exhausted")).toHaveLength(4);
    const ordinals = results
      .filter((result) => result.status === "redeemed")
      .map((result) => result.ordinal)
      .sort((left, right) => left - right);
    expect(ordinals).toEqual([1, 2, 3]);
    expect(await store.getCheckpoint()).toMatchObject({ revision: 3 });
  });

  it("returns the original signed receipt for an exact retry after expiry without signing again", async () => {
    const store = new FileRedemptionStore({ filePath: join(root, "retry.ledger") });
    const request = makeRequest(id(210));
    const firstFactory = vi.fn(receiptFactory(request));
    const first = await store.consume(request, firstFactory);
    expect(first.status).toBe("redeemed");
    if (first.status !== "redeemed") return;

    const retryRequest = makeRequest(id(210), {
      checkedAt: "2028-01-01T00:00:00.000Z",
    });
    const retryFactory = vi.fn(receiptFactory(retryRequest));
    const retry = await store.consume(retryRequest, retryFactory);
    expect(retry).toMatchObject({ status: "redeemed", ordinal: 1, replayed: true });
    if (retry.status === "redeemed") {
      expect(retry.receipt).toEqual(first.receipt);
    }
    expect(firstFactory).toHaveBeenCalledTimes(1);
    expect(retryFactory).not.toHaveBeenCalled();
  });

  it("persists signed receipts across store instances and exports canonical snapshots", async () => {
    const path = join(root, "restart.ledger");
    const store = new FileRedemptionStore({ filePath: path });
    const request = makeRequest(id(220));
    const committed = await store.consume(request, receiptFactory(request));
    expect(committed.status).toBe("redeemed");

    const reopened = new FileRedemptionStore({ filePath: path });
    const receipt = await reopened.getReceipt(id(220));
    expect(receipt).toBeDefined();
    expect(receipt?.payload.ticketDigest.equals(TICKET_DIGEST)).toBe(true);
    const snapshot = await reopened.exportSnapshot();
    const checkpoint = await reopened.getCheckpoint();
    expect(new TextDecoder().decode(snapshot)).toContain('"schema":"MJKTIX-REDEMPTION-LEDGER"');

    const restored = new FileRedemptionStore({ filePath: join(root, "restored.ledger") });
    const restoredCheckpoint = await restored.restoreSnapshot(snapshot, checkpoint);
    expect(restoredCheckpoint).toEqual(checkpoint);
    expect(await restored.getReceipt(id(220))).toEqual(receipt);
  });

  it("imports only independently verified receipts, is idempotent, and surfaces conflicting reuse", async () => {
    const source = new FileRedemptionStore({ filePath: join(root, "source.ledger") });
    const request = makeRequest(id(230));
    const committed = await source.consume(request, receiptFactory(request));
    if (committed.status !== "redeemed") throw new Error("Expected source redemption to commit.");
    const exported = await source.exportReceipt(id(230));
    if (!exported) throw new Error("Expected committed receipt export.");

    const target = new FileRedemptionStore({ filePath: join(root, "imported.ledger") });
    const importOptions = {
      verifyReceipt: async () => true,
      verifyTicketBinding: async () => true,
    };
    const imported = await target.importReceipt(exported, importOptions);
    expect(imported).toMatchObject({ status: "imported", ordinal: 1 });
    const duplicate = await target.importReceipt(exported, importOptions);
    expect(duplicate).toMatchObject({ status: "already-present", ordinal: 1 });

    const changedPayload = Object.freeze({ ...committed.receipt.payload, ordinal: 2 });
    const changedBytes = buildTicketRedemptionReceiptSigningBytes(changedPayload);
    const changedSignature = await signer.sign({
      purpose: TICKET_REDEMPTION_RECEIPT_PURPOSE,
      payload: changedBytes,
      timestamp: request.redeemedAt,
      requiredAlgorithms: signer.identity.algorithms,
    });
    const conflictingReceipt = Object.freeze({ payload: changedPayload, signature: changedSignature });
    const { serializeTicketRedemptionReceipt } = await import("../../src/core/protocol/v1/redemption-receipt.js");
    const conflict = await target.importReceipt(serializeTicketRedemptionReceipt(conflictingReceipt), importOptions);
    expect(conflict.status).toBe("conflict");
  });

  it("requires receipt and original-ticket verification before import", async () => {
    const source = new FileRedemptionStore({ filePath: join(root, "untrusted-source.ledger") });
    const request = makeRequest(id(240));
    await source.consume(request, receiptFactory(request));
    const exported = await source.exportReceipt(id(240));
    if (!exported) throw new Error("Expected committed receipt export.");
    const target = new FileRedemptionStore({ filePath: join(root, "untrusted-target.ledger") });
    await expect(target.importReceipt(exported, {
      verifyReceipt: async () => false,
      verifyTicketBinding: async () => true,
    })).rejects.toMatchObject({ code: MAJIK_TICKET_ERROR.UNTRUSTED_AUTHORITY });
    await expect(target.importReceipt(exported, {
      verifyReceipt: async () => true,
      verifyTicketBinding: async () => false,
    })).rejects.toMatchObject({ code: MAJIK_TICKET_ERROR.REDEMPTION_NOT_AUTHORIZED });
  });

  it("detects ledger corruption and refuses automatic initialization or replacement", async () => {
    const path = join(root, "corrupt.ledger");
    const store = new FileRedemptionStore({ filePath: path });
    const request = makeRequest(id(250));
    await store.consume(request, receiptFactory(request));
    const original = await readFile(path);
    await writeFile(path, Buffer.concat([original, Buffer.from("tamper")]));
    await expect(store.getCheckpoint()).rejects.toMatchObject({
      code: MAJIK_TICKET_ERROR.REDEMPTION_STORE_ERROR,
    });
    await expect(store.initialize()).rejects.toMatchObject({
      code: MAJIK_TICKET_ERROR.REDEMPTION_STORE_ERROR,
    });
  });

  it("rejects backup rollback against an independently retained newer checkpoint", async () => {
    const path = join(root, "checkpoint.ledger");
    const store = new FileRedemptionStore({ filePath: path });
    const firstRequest = makeRequest(id(260));
    await store.consume(firstRequest, receiptFactory(firstRequest));
    const oldSnapshot = await store.exportSnapshot();
    const oldCheckpoint = await store.getCheckpoint();

    const secondRequest = makeRequest(id(261), {
      redeemedAt: "2027-04-01T10:00:00.000Z",
      checkedAt: "2027-04-01T10:00:00.000Z",
    });
    await store.consume(secondRequest, receiptFactory(secondRequest));
    const newerCheckpoint = await store.getCheckpoint();
    const restore = new FileRedemptionStore({ filePath: join(root, "rollback.ledger") });
    await expect(restore.restoreSnapshot(oldSnapshot, newerCheckpoint)).rejects.toMatchObject({
      code: MAJIK_TICKET_ERROR.REDEMPTION_STORE_ERROR,
    });
    expect(oldCheckpoint.revision).toBe(1);
  });

  it("does not allocate an ordinal when receipt signing fails before the durable commit", async () => {
    const store = new FileRedemptionStore({ filePath: join(root, "signing-failure.ledger") });
    const failedRequest = makeRequest(id(270));
    await expect(store.consume(failedRequest, async () => {
      throw new Error("simulated receipt signer failure");
    })).rejects.toMatchObject({
      code: MAJIK_TICKET_ERROR.REDEMPTION_STORE_ERROR,
    });

    const retryRequest = makeRequest(id(271));
    const result = await store.consume(retryRequest, receiptFactory(retryRequest));
    expect(result).toMatchObject({ status: "redeemed", ordinal: 1 });
  });

  it("enforces single-use and allows bounded unlimited-mode accounting", async () => {
    const singleStore = new FileRedemptionStore({ filePath: join(root, "single.ledger") });
    const singleOne = makeRequest(id(280), { usage: { mode: "single" } });
    const first = await singleStore.consume(singleOne, receiptFactory(singleOne));
    const singleTwo = makeRequest(id(281), { usage: { mode: "single" } });
    const second = await singleStore.consume(singleTwo, receiptFactory(singleTwo));
    expect(first).toMatchObject({ status: "redeemed", ordinal: 1, remainingUses: 0 });
    expect(second).toMatchObject({ status: "duplicate", remainingUses: 0 });

    const unlimitedStore = new FileRedemptionStore({ filePath: join(root, "unlimited.ledger") });
    const unlimitedOne = makeRequest(id(282), { usage: { mode: "unlimited" } });
    const unlimitedTwo = makeRequest(id(283), {
      usage: { mode: "unlimited" },
      redeemedAt: "2027-04-01T10:00:00.000Z",
      checkedAt: "2027-04-01T10:00:00.000Z",
    });
    const firstUnlimited = await unlimitedStore.consume(unlimitedOne, receiptFactory(unlimitedOne));
    const secondUnlimited = await unlimitedStore.consume(unlimitedTwo, receiptFactory(unlimitedTwo));
    expect(firstUnlimited).toMatchObject({ status: "redeemed", ordinal: 1, remainingUses: null });
    expect(secondUnlimited).toMatchObject({ status: "redeemed", ordinal: 2, remainingUses: null });
  });

  it("fails closed when another recovery operation owns the stale-lock recovery guard", async () => {
    const path = join(root, "recovery-guard.ledger");
    const store = new FileRedemptionStore({ filePath: path });
    const lockPath = path + ".lock";
    const recoveryPath = lockPath + ".recovery";
    const lockContents = JSON.stringify({
      pid: 2_000_000_000,
      hostname: (await import("node:os")).hostname(),
      token: "stale-test-lock",
      createdAt: REDEEMED_AT,
    });
    await writeFile(lockPath, lockContents);
    await writeFile(recoveryPath, JSON.stringify({
      pid: process.pid,
      hostname: (await import("node:os")).hostname(),
      token: "active-recovery",
      createdAt: REDEEMED_AT,
    }));

    await expect(store.recoverStaleLock()).rejects.toMatchObject({
      code: MAJIK_TICKET_ERROR.REDEMPTION_STORE_ERROR,
    });
    expect(await readFile(lockPath, "utf8")).toBe(lockContents);
  });

  it("fails closed when a persisted lock is stale until an operator explicitly reclaims it", async () => {
    const path = join(root, "stale-lock.ledger");
    const store = new FileRedemptionStore({ filePath: path, lockTimeoutMs: 20, lockPollIntervalMs: 2 });
    await writeFile(path + ".lock", JSON.stringify({
      pid: 2_000_000_000,
      hostname: (await import("node:os")).hostname(),
      token: "stale-test-lock",
      createdAt: REDEEMED_AT,
    }));
    await expect(store.getCheckpoint()).rejects.toMatchObject({
      code: MAJIK_TICKET_ERROR.REDEMPTION_STORE_ERROR,
    });
    await store.recoverStaleLock();
    expect((await store.initialize()).revision).toBe(0);
  });
});
