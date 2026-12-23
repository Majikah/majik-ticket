import { createHash, randomUUID } from "node:crypto";
import { MajikHash } from "@majikah/majik-signature";
import { hostname } from "node:os";
import { dirname, resolve } from "node:path";
import { promises as fs } from "node:fs";
import type {
  RedemptionLedgerCheckpoint,
  RedemptionReceiptImportResult,
  TicketRedemptionReceipt,
} from "../core/domain/redemption-receipt.js";
import type { TicketUsagePolicy, TicketValidity } from "../core/domain/validity.js";
import type { TicketDigest } from "../core/identity/digests.js";
import { assertTicketDigest } from "../core/identity/digests.js";
import {
  parseAuthorityId,
  parseRedemptionId,
  parseTicketId,
  parseVerifierId,
} from "../core/identity/ids.js";
import {
  MAJIK_TICKET_ERROR,
  MajikTicketValidationError,
  TicketRedemptionError,
} from "../core/errors/errors.js";
import type { RedemptionReceiptSyncStore } from "../core/ports/redemption-sync.js";
import type {
  RedemptionConsumeRequest,
  RedemptionReceiptFactory,
  RedemptionStore,
  RedemptionStoreResult,
} from "../core/ports/redemption-store.js";
import {
  parseTicketRedemptionReceipt,
  serializeTicketRedemptionReceipt,
  validateTicketRedemptionReceipt,
} from "../core/protocol/v1/redemption-receipt.js";
import { assertCanonicalUtcTimestamp, isPlainRecord } from "../core/validation/common.js";
import { validateUsagePolicy } from "../core/validation/ticket.js";

const LEDGER_SCHEMA = "MJKTIX-REDEMPTION-LEDGER";
const LEDGER_VERSION = 1;
const LEDGER_DOMAIN = "MajikTicket/MJKTIX/V1/redemption-ledger-record\0";
const MAX_LEDGER_BYTES = 4_194_304;
const MAX_LEDGER_RECORDS = 16_000;

interface StoredDigest {
  readonly alg: string;
  readonly hash: string;
}

interface StoredRequest {
  readonly authorityId: string;
  readonly ticketId: string;
  readonly ticketDigest: StoredDigest;
  readonly redemptionId: string;
  readonly verifierId: string;
  readonly usage: TicketUsagePolicy;
  readonly validity: TicketValidity;
  readonly redeemedAt: string;
  readonly checkedAt: string;
}

interface StoredRecordBody {
  readonly sequence: number;
  readonly previousHash: string;
  readonly request: StoredRequest;
  readonly ordinal: number;
  readonly remainingUses: number | null;
  readonly receipt: string;
  readonly imported: boolean;
}

interface StoredRecord extends StoredRecordBody {
  readonly hash: string;
}

interface LedgerState {
  readonly schema: typeof LEDGER_SCHEMA;
  readonly version: typeof LEDGER_VERSION;
  readonly ledgerId: string;
  readonly revision: number;
  readonly headHash: string;
  readonly records: readonly StoredRecord[];
}

export interface FileRedemptionStoreOptions {
  /** Absolute or relative path to the private local ledger file. */
  readonly filePath: string;
  /** Maximum time to wait for a same-host process lock. Defaults to 30 seconds. */
  readonly lockTimeoutMs?: number;
  /** Lock retry interval. Defaults to 25 ms. */
  readonly lockPollIntervalMs?: number;
}

export interface FileRedemptionStoreImportOptions {
  /** Must independently validate the receipt signer's identity and signature. */
  readonly verifyReceipt: (receipt: TicketRedemptionReceipt) => Promise<boolean>;
  /** Must verify the ticket digest, signed validity, and usage claims against the originating finalized ticket. */
  readonly verifyTicketBinding: (receipt: TicketRedemptionReceipt) => Promise<boolean>;
}

/**
 * Reference durable local redemption store.
 *
 * Atomicity is coordinated by an exclusive lock file on one host and atomic
 * same-directory replacement writes. It is intended for local filesystems,
 * not arbitrary network shares or multi-host distributed coordination.
 */
export class FileRedemptionStore implements RedemptionStore, RedemptionReceiptSyncStore {
  readonly filePath: string;
  readonly lockPath: string;
  readonly #lockTimeoutMs: number;
  readonly #lockPollIntervalMs: number;

  constructor(options: FileRedemptionStoreOptions) {
    if (!options || typeof options.filePath !== "string" || options.filePath.trim().length === 0) {
      throw new TypeError("FileRedemptionStore requires a non-empty filePath.");
    }
    const timeout = options.lockTimeoutMs ?? 30_000;
    const poll = options.lockPollIntervalMs ?? 25;
    if (!Number.isSafeInteger(timeout) || timeout < 1 || timeout > 120_000) {
      throw new RangeError("lockTimeoutMs must be between 1 and 120000.");
    }
    if (!Number.isSafeInteger(poll) || poll < 1 || poll > 5_000) {
      throw new RangeError("lockPollIntervalMs must be between 1 and 5000.");
    }
    this.filePath = resolve(options.filePath);
    this.lockPath = this.filePath + ".lock";
    this.#lockTimeoutMs = timeout;
    this.#lockPollIntervalMs = poll;
  }

  /** Create an empty ledger if absent; an existing corrupt ledger is never reset. */
  async initialize(): Promise<RedemptionLedgerCheckpoint> {
    return this.#withLock(async (state, created) => ({
      value: checkpointOf(state),
      next: state,
      dirty: created,
    }));
  }

  async consume(
    request: RedemptionConsumeRequest,
    createReceipt: RedemptionReceiptFactory,
  ): Promise<RedemptionStoreResult> {
    const normalized = normalizeRequest(request);
    return this.#withLock<RedemptionStoreResult>(async (state) => {
      const existing = state.records.find((record) => record.request.redemptionId === normalized.redemptionId);
      if (existing) {
        if (canonicalJson(stableRequest(existing.request)) !== canonicalJson(stableRequest(normalized))) {
          return {
            value: {
              status: "conflict",
              reason: "The redemption ID is already bound to different stable request content.",
            } satisfies RedemptionStoreResult,
            next: state,
            dirty: false,
          };
        }
        const receipt = parseReceiptBase64(existing.receipt);
        return {
          value: {
            status: "redeemed",
            ordinal: existing.ordinal,
            remainingUses: existing.remainingUses,
            replayed: true,
            receipt,
          } satisfies RedemptionStoreResult,
          next: state,
          dirty: false,
        };
      }

      assertNewRequestTimeWindow(normalized);
      const ticketRecords = recordsForTicket(state, normalized.authorityId, normalized.ticketId);
      assertTicketLedgerConsistency(ticketRecords, normalized);
      const used = ticketRecords.length;
      const maximum = maximumRedemptions(normalized.usage);
      if (maximum !== null && used >= maximum) {
        return {
          value: normalized.usage.mode === "single"
            ? { status: "duplicate", remainingUses: 0 }
            : { status: "exhausted", remainingUses: 0 },
          next: state,
          dirty: false,
        };
      }

      const ordinal = used + 1;
      const remainingUses = remainingAfterUse(normalized.usage, ordinal);
      const receipt = await createReceipt({ ordinal, remainingUses });
      validateTicketRedemptionReceipt(receipt);
      assertReceiptMatchesRequest(receipt, normalized, ordinal);
      const receiptBytes = serializeTicketRedemptionReceipt(receipt);
      const next = appendRecord(state, normalized, ordinal, remainingUses, receiptBytes, false);
      return {
        value: {
          status: "redeemed",
          ordinal,
          remainingUses,
          replayed: false,
          receipt,
        } satisfies RedemptionStoreResult,
        next,
        dirty: true,
      };
    });
  }

  /** Return a detached, canonical receipt export, or undefined when absent. */
  async exportReceipt(redemptionId: string): Promise<Uint8Array | undefined> {
    const id = parseRedemptionId(redemptionId);
    return this.#withLock(async (state) => {
      const record = state.records.find((entry) => entry.request.redemptionId === id);
      return {
        value: record ? Uint8Array.from(Buffer.from(record.receipt, "base64")) : undefined,
        next: state,
        dirty: false,
      };
    });
  }

  /** Return detached canonical bytes for every committed signed receipt. */
  async listReceipts(): Promise<readonly Uint8Array[]> {
    return this.#withLock(async (state) => ({
      value: Object.freeze(state.records.map((record) => Uint8Array.from(Buffer.from(record.receipt, "base64")))),
      next: state,
      dirty: false,
    }));
  }
  /** Return and validate the receipt for one committed redemption. */
  async getReceipt(redemptionId: string): Promise<TicketRedemptionReceipt | undefined> {
    const bytes = await this.exportReceipt(redemptionId);
    return bytes ? parseTicketRedemptionReceipt(bytes) : undefined;
  }

  /**
   * Import one historical receipt after independently verifying its signer.
   * Imports are ordered: the next receipt for a ticket must be the next ordinal.
   * Cross-ledger reconciliation and unordered merge are intentionally Phase 6.
   */
  async importReceipt(
    input: Uint8Array | ArrayBuffer,
    options: FileRedemptionStoreImportOptions,
  ): Promise<RedemptionReceiptImportResult> {
    const receipt = parseTicketRedemptionReceipt(input);
    if (!await options.verifyReceipt(receipt)) {
      throw new TicketRedemptionError(
        "Receipt import requires a valid signature from an independently trusted receipt signer.",
        MAJIK_TICKET_ERROR.UNTRUSTED_AUTHORITY,
      );
    }
    if (!await options.verifyTicketBinding(receipt)) {
      throw new TicketRedemptionError(
        "Receipt import requires the original ticket to authenticate its digest, validity, and usage policy.",
        MAJIK_TICKET_ERROR.REDEMPTION_NOT_AUTHORIZED,
      );
    }
    const receiptBytes = serializeTicketRedemptionReceipt(receipt);
    const payload = receipt.payload;
    const importRequest: RedemptionConsumeRequest = {
      authorityId: payload.authorityId,
      ticketId: payload.ticketId,
      ticketDigest: payload.ticketDigest,
      redemptionId: payload.redemptionId,
      verifierId: payload.verifierId,
      usage: payload.usage,
      validity: payload.validity,
      redeemedAt: payload.redeemedAt,
      checkedAt: payload.redeemedAt,
    };

    return this.#withLock<RedemptionReceiptImportResult>(async (state) => {
      const existing = state.records.find((record) => record.request.redemptionId === payload.redemptionId);
      if (existing) {
        if (existing.receipt === Buffer.from(receiptBytes).toString("base64")) {
          return {
            value: {
              status: "already-present",
              redemptionId: payload.redemptionId,
              ordinal: existing.ordinal,
            },
            next: state,
            dirty: false,
          };
        }
        return {
          value: {
            status: "conflict",
            redemptionId: payload.redemptionId,
            reason: "A different signed receipt already occupies this redemption ID.",
          },
          next: state,
          dirty: false,
        };
      }

      const liveRequest = normalizeRequest(importRequest);
      assertImportedRequestTimeWindow(liveRequest);
      const ticketRecords = recordsForTicket(state, liveRequest.authorityId, liveRequest.ticketId);
      assertTicketLedgerConsistency(ticketRecords, liveRequest);
      const expectedOrdinal = ticketRecords.length + 1;
      if (payload.ordinal !== expectedOrdinal) {
        return {
          value: {
            status: "conflict",
            redemptionId: payload.redemptionId,
            reason: "Receipt ordinal is not the next sequential use in this local ledger; import the missing prior receipts first.",
          },
          next: state,
          dirty: false,
        };
      }
      const maximum = maximumRedemptions(liveRequest.usage);
      if (maximum !== null && payload.ordinal > maximum) {
        return {
          value: {
            status: "conflict",
            redemptionId: payload.redemptionId,
            reason: "Receipt ordinal exceeds the ticket's signed usage allowance.",
          },
          next: state,
          dirty: false,
        };
      }
      const remainingUses = remainingAfterUse(liveRequest.usage, payload.ordinal);
      const next = appendRecord(state, liveRequest, payload.ordinal, remainingUses, receiptBytes, true);
      return {
        value: {
          status: "imported",
          redemptionId: payload.redemptionId,
          ordinal: payload.ordinal,
        },
        next,
        dirty: true,
      };
    });
  }

  /** Export a complete, integrity-checked local snapshot for operator backup. */
  async exportSnapshot(): Promise<Uint8Array> {
    return this.#withLock(async (state) => ({
      value: new TextEncoder().encode(canonicalJson(state)),
      next: state,
      dirty: false,
    }));
  }

  /** Return the current ledger high-water mark for storage outside this ledger. */
  async getCheckpoint(): Promise<RedemptionLedgerCheckpoint> {
    return this.#withLock(async (state) => ({
      value: checkpointOf(state),
      next: state,
      dirty: false,
    }));
  }

  /**
   * Explicit restore. The independently retained checkpoint must be present in
   * the supplied snapshot, preventing restoration to a snapshot older than that
   * external high-water mark. Without an external checkpoint, rollback cannot
   * be detected by a local hash chain alone.
   */
  async restoreSnapshot(
    snapshotBytes: Uint8Array | ArrayBuffer,
    minimumCheckpoint: RedemptionLedgerCheckpoint,
  ): Promise<RedemptionLedgerCheckpoint> {
    const incoming = decodeLedgerSnapshot(snapshotBytes);
    validateCheckpoint(minimumCheckpoint);
    if (incoming.ledgerId !== minimumCheckpoint.ledgerId) {
      throw new TicketRedemptionError("Snapshot ledger identity does not match the independently retained checkpoint.", MAJIK_TICKET_ERROR.REDEMPTION_STORE_ERROR);
    }
    const checkpointHash = hashAtRevision(incoming, minimumCheckpoint.revision);
    if (
      incoming.revision < minimumCheckpoint.revision ||
      checkpointHash !== minimumCheckpoint.headHash
    ) {
      throw new TicketRedemptionError("Snapshot is behind or forks the independently retained redemption checkpoint.", MAJIK_TICKET_ERROR.REDEMPTION_STORE_ERROR);
    }

    return this.#withLock(async () => {
      // A missing file may be restored. An unreadable or corrupt existing file
      // is never overwritten automatically: quarantine it explicitly first.
      let current: LedgerState | undefined;
      try {
        current = await this.#readState();
      } catch (error) {
        if (!isNodeError(error) || error.code !== "ENOENT") {
          throw storageError("Current ledger is corrupt or inaccessible; quarantine it manually before restoring.", error);
        }
      }
      if (
        current !== undefined &&
        (
          current.ledgerId !== incoming.ledgerId ||
          incoming.revision < current.revision ||
          hashAtRevision(incoming, current.revision) !== current.headHash
        )
      ) {
        throw new TicketRedemptionError("Restore would roll back or fork the readable current ledger.", MAJIK_TICKET_ERROR.REDEMPTION_STORE_ERROR);
      }
      return {
        value: checkpointOf(incoming),
        next: incoming,
        dirty: true,
      };
    });
  }

  /**
   * Recover a lock left by a process that is no longer running on this host.
   * Foreign-host or malformed locks are never deleted automatically.
   */
  async recoverStaleLock(): Promise<void> {
    let raw: string;
    try {
      raw = await fs.readFile(this.lockPath, "utf8");
    } catch (error) {
      if (isNodeError(error) && error.code === "ENOENT") return;
      throw storageError("Unable to inspect redemption lock.", error);
    }
    let lock: unknown;
    try {
      lock = JSON.parse(raw);
    } catch (cause) {
      throw storageError("Redemption lock metadata is malformed; inspect it manually before removal.", cause);
    }
    if (
      !isPlainRecord(lock) ||
      lock.hostname !== hostname() ||
      !Number.isSafeInteger(lock.pid) ||
      (lock.pid as number) <= 0
    ) {
      throw storageError("Redemption lock is foreign or invalid; automatic stale-lock recovery is refused.");
    }
    try {
      process.kill(lock.pid as number, 0);
      throw storageError("The recorded lock owner process is still running; the lock cannot be reclaimed.");
    } catch (error) {
      if (error instanceof TicketRedemptionError) throw error;
      if (!isNodeError(error) || error.code !== "ESRCH") {
        throw storageError("The lock owner process could not be proven absent.", error);
      }
    }
    await fs.unlink(this.lockPath);
  }

  async #withLock<T>(
    operation: (state: LedgerState, created: boolean) => Promise<{ readonly value: T; readonly next: LedgerState; readonly dirty: boolean }>,
  ): Promise<T> {
    const release = await this.#acquireLock();
    try {
      let state: LedgerState;
      let created = false;
      try {
        state = await this.#readState();
      } catch (error) {
        if (isNodeError(error) && error.code === "ENOENT") {
          state = createEmptyLedger();
          created = true;
        } else {
          throw storageError("Redemption ledger is missing or corrupt; it was not reset.", error);
        }
      }
      const result = await operation(state, created);
      if (created || result.dirty) await this.#writeState(result.next);
      return result.value;
    } catch (error) {
      if (error instanceof TicketRedemptionError || error instanceof MajikTicketValidationError) throw error;
      throw storageError("Durable redemption operation failed.", error);
    } finally {
      await release();
    }
  }

  async #acquireLock(): Promise<() => Promise<void>> {
    await fs.mkdir(dirname(this.filePath), { recursive: true });
    const deadline = Date.now() + this.#lockTimeoutMs;
    const token = randomUUID();
    while (Date.now() <= deadline) {
      try {
        const handle = await fs.open(this.lockPath, "wx", 0o600);
        try {
          await handle.writeFile(JSON.stringify({ pid: process.pid, hostname: hostname(), token, createdAt: new Date().toISOString() }));
          await handle.sync();
        } finally {
          await handle.close();
        }
        return async () => {
          try {
            const current = JSON.parse(await fs.readFile(this.lockPath, "utf8")) as { token?: unknown };
            if (current.token === token) await fs.unlink(this.lockPath);
          } catch (error) {
            if (!(isNodeError(error) && error.code === "ENOENT")) {
              throw storageError("Unable to release redemption lock.", error);
            }
          }
        };
      } catch (error) {
        if (!await isLockContentionError(error, this.lockPath)) {
          throw storageError("Unable to acquire redemption lock.", error);
        }
        await delay(this.#lockPollIntervalMs);
      }
    }
    throw new TicketRedemptionError(
      "Timed out waiting for the local redemption ledger lock.",
      MAJIK_TICKET_ERROR.REDEMPTION_STORE_ERROR,
    );
  }

  async #readState(): Promise<LedgerState> {
    const bytes = await fs.readFile(this.filePath);
    if (bytes.byteLength > MAX_LEDGER_BYTES) {
      throw storageError("Redemption ledger exceeds its configured size limit.");
    }
    return decodeLedgerSnapshot(bytes);
  }

  async #writeState(state: LedgerState): Promise<void> {
    const bytes = new TextEncoder().encode(canonicalJson(state));
    if (bytes.byteLength > MAX_LEDGER_BYTES) {
      throw new TicketRedemptionError("Redemption ledger reached its configured size limit; export or archive it before further writes.", MAJIK_TICKET_ERROR.INPUT_LIMIT_EXCEEDED);
    }
    const temporaryPath = this.filePath + "." + process.pid + "." + randomUUID() + ".tmp";
    const handle = await fs.open(temporaryPath, "wx", 0o600);
    try {
      await handle.writeFile(bytes);
      await handle.sync();
    } finally {
      await handle.close();
    }
    try {
      await fs.rename(temporaryPath, this.filePath);
      if (process.platform !== "win32") {
        const directory = await fs.open(dirname(this.filePath), "r");
        try {
          await directory.sync();
        } finally {
          await directory.close();
        }
      }
    } catch (error) {
      try { await fs.unlink(temporaryPath); } catch { /* best-effort cleanup */ }
      throw storageError("Atomic redemption-ledger replacement failed.", error);
    }
  }
}

async function isLockContentionError(error: unknown, lockPath: string): Promise<boolean> {
  if (!isNodeError(error)) return false;
  if (error.code === "EEXIST") return true;

  // Windows may report an existing exclusively-created file as EPERM/EACCES
  // instead of EEXIST. Confirm that the lock path is present before treating
  // those platform-specific errors as ordinary contention.
  if (
    process.platform !== "win32" ||
    (error.code !== "EPERM" && error.code !== "EACCES")
  ) return false;

  try {
    await fs.lstat(lockPath);
    return true;
  } catch (inspectionError) {
    if (isNodeError(inspectionError) && inspectionError.code === "ENOENT") return false;
    throw storageError("Unable to inspect redemption lock while handling Windows file-lock contention.", inspectionError);
  }
}

function delay(milliseconds: number): Promise<void> {
  return new Promise((resolveDelay) => setTimeout(resolveDelay, milliseconds));
}

function isNodeError(error: unknown): error is NodeJS.ErrnoException {
  return error instanceof Error && "code" in error;
}

function storageError(message: string, cause?: unknown): TicketRedemptionError {
  return new TicketRedemptionError(message, MAJIK_TICKET_ERROR.REDEMPTION_STORE_ERROR, cause);
}

function createEmptyLedger(): LedgerState {
  const ledgerId = randomUUID();
  return Object.freeze({
    schema: LEDGER_SCHEMA,
    version: LEDGER_VERSION,
    ledgerId,
    revision: 0,
    headHash: genesisHash(ledgerId),
    records: Object.freeze([]),
  });
}

function genesisHash(ledgerId: string): string {
  return createHash("sha3-512").update("MajikTicket/MJKTIX/V1/redemption-ledger-genesis\0" + ledgerId).digest("hex");
}

function canonicalJson(value: unknown): string {
  if (
    value === null ||
    typeof value === "string" ||
    typeof value === "boolean" ||
    (typeof value === "number" && Number.isSafeInteger(value))
  ) return JSON.stringify(value);
  if (Array.isArray(value)) return "[" + value.map((entry) => canonicalJson(entry)).join(",") + "]";
  if (isPlainRecord(value)) {
    return "{" + Object.keys(value).sort().map((key) => JSON.stringify(key) + ":" + canonicalJson(value[key])).join(",") + "}";
  }
  throw new TypeError("Redemption ledger contains a non-canonical JSON value.");
}

function hashRecord(body: StoredRecordBody): string {
  return createHash("sha3-512").update(LEDGER_DOMAIN).update(canonicalJson(body)).digest("hex");
}

function storeDigest(digest: TicketDigest): StoredDigest {
  assertTicketDigest(digest, "ticketDigest");
  const cbor = digest.toCBOR();
  return Object.freeze({
    alg: cbor.alg,
    hash: Buffer.from(cbor.hash).toString("base64"),
  });
}

function liveDigest(digest: StoredDigest): TicketDigest {
  if (typeof digest.alg !== "string" || typeof digest.hash !== "string") {
    throw storageError("Stored ticket digest is malformed.");
  }
  const bytes = Buffer.from(digest.hash, "base64");
  if (bytes.byteLength === 0 || bytes.toString("base64") !== digest.hash) {
    throw storageError("Stored ticket digest bytes are not canonical Base64.");
  }
  const value = MajikHashFromCbor(digest.alg, new Uint8Array(bytes));
  assertTicketDigest(value, "ledger.request.ticketDigest");
  return value;
}

function MajikHashFromCbor(alg: string, hash: Uint8Array): TicketDigest {
  return MajikHash.fromCBOR({ alg, hash });
}

function normalizeRequest(request: RedemptionConsumeRequest): StoredRequest {
  parseAuthorityId(request.authorityId);
  parseTicketId(request.ticketId);
  parseRedemptionId(request.redemptionId);
  parseVerifierId(request.verifierId);
  assertTicketDigest(request.ticketDigest, "ticketDigest");
  validateUsagePolicy(request.usage);
  assertCanonicalUtcTimestamp(request.validity.issuedAt, "validity.issuedAt");
  assertCanonicalUtcTimestamp(request.validity.expiresAt, "validity.expiresAt");
  if (request.validity.notBefore !== undefined) assertCanonicalUtcTimestamp(request.validity.notBefore, "validity.notBefore");
  if (Date.parse(request.validity.expiresAt) <= Date.parse(request.validity.issuedAt)) {
    throw new TicketRedemptionError("Signed ticket validity interval is invalid.", MAJIK_TICKET_ERROR.REDEMPTION_NOT_AUTHORIZED);
  }
  if (request.validity.notBefore !== undefined && Date.parse(request.validity.notBefore) >= Date.parse(request.validity.expiresAt)) {
    throw new TicketRedemptionError("Ticket notBefore must precede expiresAt.", MAJIK_TICKET_ERROR.REDEMPTION_NOT_AUTHORIZED);
  }
  assertCanonicalUtcTimestamp(request.redeemedAt, "redeemedAt");
  assertCanonicalUtcTimestamp(request.checkedAt, "checkedAt");
  return Object.freeze({
    authorityId: request.authorityId,
    ticketId: request.ticketId,
    ticketDigest: storeDigest(request.ticketDigest),
    redemptionId: request.redemptionId,
    verifierId: request.verifierId,
    usage: Object.freeze({ ...request.usage }),
    validity: Object.freeze({ ...request.validity }),
    redeemedAt: request.redeemedAt,
    checkedAt: request.checkedAt,
  });
}

function stableRequest(request: StoredRequest): Omit<StoredRequest, "checkedAt"> {
  const { checkedAt: _checkedAt, ...stable } = request;
  return stable;
}

function assertNewRequestTimeWindow(request: StoredRequest): void {
  const issuedAt = Date.parse(request.validity.issuedAt);
  const notBefore = request.validity.notBefore === undefined ? issuedAt : Date.parse(request.validity.notBefore);
  const redeemedAt = Date.parse(request.redeemedAt);
  const checkedAt = Date.parse(request.checkedAt);
  const expiresAt = Date.parse(request.validity.expiresAt);
  if (redeemedAt < issuedAt || redeemedAt < notBefore || checkedAt < redeemedAt || checkedAt < notBefore) {
    throw new TicketRedemptionError("Redemption attempt is before the signed validity window or after the current check time.", MAJIK_TICKET_ERROR.NOT_YET_VALID);
  }
  if (checkedAt >= expiresAt || redeemedAt >= expiresAt) {
    throw new TicketRedemptionError("Ticket expired before the new redemption could be committed.", MAJIK_TICKET_ERROR.TICKET_EXPIRED);
  }
}

function assertImportedRequestTimeWindow(request: StoredRequest): void {
  const issuedAt = Date.parse(request.validity.issuedAt);
  const notBefore = request.validity.notBefore === undefined ? issuedAt : Date.parse(request.validity.notBefore);
  const redeemedAt = Date.parse(request.redeemedAt);
  const expiresAt = Date.parse(request.validity.expiresAt);
  if (redeemedAt < issuedAt || redeemedAt < notBefore || redeemedAt >= expiresAt) {
    throw new TicketRedemptionError("Imported receipt timestamp is outside the ticket's signed validity interval.", MAJIK_TICKET_ERROR.INVALID_TICKET);
  }
}

function recordsForTicket(state: LedgerState, authorityId: string, ticketId: string): readonly StoredRecord[] {
  return state.records.filter((record) =>
    record.request.authorityId === authorityId && record.request.ticketId === ticketId
  );
}

function assertTicketLedgerConsistency(
  records: readonly StoredRecord[],
  request: StoredRequest,
): void {
  for (let index = 0; index < records.length; index += 1) {
    const prior = records[index]!;
    if (
      prior.request.ticketDigest.alg !== request.ticketDigest.alg ||
      prior.request.ticketDigest.hash !== request.ticketDigest.hash ||
      canonicalJson(prior.request.usage) !== canonicalJson(request.usage) ||
      canonicalJson(prior.request.validity) !== canonicalJson(request.validity) ||
      prior.ordinal !== index + 1
    ) {
      throw storageError("Ticket identity, digest, usage, validity, or ordinal conflicts with existing ledger history.");
    }
  }
}

function maximumRedemptions(usage: TicketUsagePolicy): number | null {
  if (usage.mode === "single") return 1;
  if (usage.mode === "limited") return usage.maxRedemptions;
  return null;
}

function remainingAfterUse(usage: TicketUsagePolicy, ordinal: number): number | null {
  if (usage.mode === "unlimited") return null;
  return Math.max(0, (usage.mode === "single" ? 1 : usage.maxRedemptions) - ordinal);
}

function receiptMatchesRequest(
  receipt: TicketRedemptionReceipt,
  request: StoredRequest,
  ordinal: number,
): boolean {
  const payload = receipt.payload;
  return payload.authorityId === request.authorityId &&
    payload.ticketId === request.ticketId &&
    payload.ticketDigest.equals(liveDigest(request.ticketDigest)) &&
    payload.redemptionId === request.redemptionId &&
    payload.verifierId === request.verifierId &&
    payload.redeemedAt === request.redeemedAt &&
    payload.ordinal === ordinal &&
    canonicalJson(payload.usage) === canonicalJson(request.usage) &&
    canonicalJson(payload.validity) === canonicalJson(request.validity);
}

function assertReceiptMatchesRequest(
  receipt: TicketRedemptionReceipt,
  request: StoredRequest,
  ordinal: number,
): void {
  if (!receiptMatchesRequest(receipt, request, ordinal)) {
    throw new TicketRedemptionError("Signed receipt payload does not match the exact atomic redemption allocation.", MAJIK_TICKET_ERROR.INVALID_SIGNATURE);
  }
}

function parseReceiptBase64(value: string): TicketRedemptionReceipt {
  const bytes = Buffer.from(value, "base64");
  if (bytes.toString("base64") !== value) throw storageError("Stored receipt encoding is not canonical Base64.");
  return parseTicketRedemptionReceipt(new Uint8Array(bytes));
}

function appendRecord(
  state: LedgerState,
  request: StoredRequest,
  ordinal: number,
  remainingUses: number | null,
  receiptBytes: Uint8Array,
  imported: boolean,
): LedgerState {
  if (state.records.length >= MAX_LEDGER_RECORDS) {
    throw new TicketRedemptionError("Redemption ledger reached its record limit; export or archive it before continuing.", MAJIK_TICKET_ERROR.INPUT_LIMIT_EXCEEDED);
  }
  const body: StoredRecordBody = {
    sequence: state.revision + 1,
    previousHash: state.headHash,
    request,
    ordinal,
    remainingUses,
    receipt: Buffer.from(receiptBytes).toString("base64"),
    imported,
  };
  const record: StoredRecord = Object.freeze({ ...body, hash: hashRecord(body) });
  return Object.freeze({
    ...state,
    revision: record.sequence,
    headHash: record.hash,
    records: Object.freeze([...state.records, record]),
  });
}

function validateCheckpoint(checkpoint: RedemptionLedgerCheckpoint): void {
  if (
    !checkpoint ||
    checkpoint.schema !== "MJKTIX-REDEMPTION-CHECKPOINT" ||
    checkpoint.version !== 1 ||
    typeof checkpoint.ledgerId !== "string" ||
    !Number.isSafeInteger(checkpoint.revision) ||
    checkpoint.revision < 0 ||
    typeof checkpoint.headHash !== "string" ||
    !/^[0-9a-f]{128}$/.test(checkpoint.headHash)
  ) {
    throw storageError("Independent redemption checkpoint is malformed.");
  }
}

function checkpointOf(state: LedgerState): RedemptionLedgerCheckpoint {
  return Object.freeze({
    schema: "MJKTIX-REDEMPTION-CHECKPOINT",
    version: 1,
    ledgerId: state.ledgerId,
    revision: state.revision,
    headHash: state.headHash,
  });
}

function hashAtRevision(state: LedgerState, revision: number): string | undefined {
  if (revision === 0) return genesisHash(state.ledgerId);
  if (revision > state.records.length || revision < 0) return undefined;
  return state.records[revision - 1]?.hash;
}

function decodeLedgerSnapshot(input: Uint8Array | ArrayBuffer): LedgerState {
  const bytes = input instanceof Uint8Array ? Uint8Array.from(input) : new Uint8Array(input.slice(0));
  if (bytes.byteLength === 0 || bytes.byteLength > MAX_LEDGER_BYTES) {
    throw storageError("Redemption snapshot is empty or exceeds its configured size limit.");
  }
  let parsed: unknown;
  let text: string;
  try {
    text = new TextDecoder("utf-8", { fatal: true }).decode(bytes);
    parsed = JSON.parse(text);
    if (canonicalJson(parsed) !== text) throw new TypeError("Snapshot JSON is not in canonical form or contains duplicate object members.");
  } catch (cause) {
    throw storageError("Redemption snapshot JSON is malformed or non-canonical.", cause);
  }
  if (!isPlainRecord(parsed)) throw storageError("Redemption snapshot root must be an object.");
  if (
    parsed.schema !== LEDGER_SCHEMA ||
    parsed.version !== LEDGER_VERSION ||
    typeof parsed.ledgerId !== "string" ||
    !Number.isSafeInteger(parsed.revision) ||
    (parsed.revision as number) < 0 ||
    typeof parsed.headHash !== "string" ||
    !Array.isArray(parsed.records) ||
    parsed.records.length > MAX_LEDGER_RECORDS ||
    parsed.revision !== parsed.records.length
  ) {
    throw storageError("Redemption snapshot header is malformed or unsupported.");
  }
  const ledgerId = parsed.ledgerId;
  let previousHash = genesisHash(ledgerId);
  const records: StoredRecord[] = [];
  const redemptionIds = new Set<string>();
  const ticketCounts = new Map<string, number>();
  for (let index = 0; index < parsed.records.length; index += 1) {
    const raw = parsed.records[index];
    if (!isPlainRecord(raw)) throw storageError("Redemption record must be a plain object.");
    const body = raw as unknown as StoredRecord;
    if (
      body.sequence !== index + 1 ||
      body.previousHash !== previousHash ||
      typeof body.hash !== "string" ||
      !/^[0-9a-f]{128}$/.test(body.hash) ||
      !isPlainRecord(body.request) ||
      typeof body.receipt !== "string" ||
      typeof body.imported !== "boolean" ||
      !Number.isSafeInteger(body.ordinal) ||
      (body.remainingUses !== null && (!Number.isSafeInteger(body.remainingUses) || body.remainingUses < 0))
    ) {
      throw storageError("Redemption record header or chain link is invalid.");
    }
    const request = normalizeStoredRequest(body.request);
    const recordBody: StoredRecordBody = {
      sequence: body.sequence,
      previousHash: body.previousHash,
      request,
      ordinal: body.ordinal,
      remainingUses: body.remainingUses,
      receipt: body.receipt,
      imported: body.imported,
    };
    if (hashRecord(recordBody) !== body.hash) throw storageError("Redemption hash chain integrity check failed.");
    if (redemptionIds.has(request.redemptionId)) throw storageError("Redemption ledger contains a duplicate redemption ID.");
    redemptionIds.add(request.redemptionId);
    const ticketKey = request.authorityId + "\0" + request.ticketId;
    const count = (ticketCounts.get(ticketKey) ?? 0) + 1;
    if (body.ordinal !== count) throw storageError("Redemption ledger contains a duplicate or non-sequential ticket ordinal.");
    const maximum = maximumRedemptions(request.usage);
    if (maximum !== null && count > maximum) throw storageError("Redemption ledger exceeds the signed ticket usage allowance.");
    const expectedRemaining = remainingAfterUse(request.usage, count);
    if (body.remainingUses !== expectedRemaining) throw storageError("Redemption ledger remaining-use value is inconsistent.");
    const receipt = parseReceiptBase64(body.receipt);
    assertReceiptMatchesRequest(receipt, request, body.ordinal);
    // Every committed entry for one ticket must preserve one digest and policy.
    const priorForTicket = records.filter((entry) => entry.request.authorityId === request.authorityId && entry.request.ticketId === request.ticketId);
    assertTicketLedgerConsistency(priorForTicket, request);
    assertNewRequestTimeWindowForState(request);
    ticketCounts.set(ticketKey, count);
    const record: StoredRecord = Object.freeze({ ...recordBody, hash: body.hash });
    records.push(record);
    previousHash = body.hash;
  }
  if (parsed.headHash !== previousHash) throw storageError("Redemption snapshot head hash does not match its final record.");
  return Object.freeze({
    schema: LEDGER_SCHEMA,
    version: LEDGER_VERSION,
    ledgerId,
    revision: parsed.revision as number,
    headHash: previousHash,
    records: Object.freeze(records),
  });
}

function normalizeStoredRequest(value: unknown): StoredRequest {
  if (!isPlainRecord(value) || !isPlainRecord(value.ticketDigest) || !isPlainRecord(value.usage) || !isPlainRecord(value.validity)) {
    throw storageError("Stored redemption request is malformed.");
  }
  const digest = value.ticketDigest as unknown as StoredDigest;
  const live = liveDigest(digest);
  const usage = value.usage as unknown as TicketUsagePolicy;
  validateUsagePolicy(usage);
  const validity = value.validity as unknown as TicketValidity;
  assertCanonicalUtcTimestamp(validity.issuedAt, "ledger.validity.issuedAt");
  assertCanonicalUtcTimestamp(validity.expiresAt, "ledger.validity.expiresAt");
  if (validity.notBefore !== undefined) assertCanonicalUtcTimestamp(validity.notBefore, "ledger.validity.notBefore");
  if (typeof value.redeemedAt !== "string" || typeof value.checkedAt !== "string") {
    throw storageError("Stored redemption timestamps are malformed.");
  }
  const request: StoredRequest = Object.freeze({
    authorityId: parseAuthorityId(value.authorityId),
    ticketId: parseTicketId(value.ticketId),
    ticketDigest: digest,
    redemptionId: parseRedemptionId(value.redemptionId),
    verifierId: parseVerifierId(value.verifierId),
    usage: Object.freeze({ ...usage }),
    validity: Object.freeze({ ...validity }),
    redeemedAt: value.redeemedAt,
    checkedAt: value.checkedAt,
  });
  assertCanonicalUtcTimestamp(request.redeemedAt, "ledger.redeemedAt");
  assertCanonicalUtcTimestamp(request.checkedAt, "ledger.checkedAt");
  assertTicketDigest(live, "ledger.ticketDigest");
  return request;
}

function assertNewRequestTimeWindowForState(request: StoredRequest): void {
  const redeemedAt = Date.parse(request.redeemedAt);
  const checkedAt = Date.parse(request.checkedAt);
  const issuedAt = Date.parse(request.validity.issuedAt);
  const notBefore = request.validity.notBefore === undefined ? issuedAt : Date.parse(request.validity.notBefore);
  const expiresAt = Date.parse(request.validity.expiresAt);
  if (redeemedAt < issuedAt || redeemedAt < notBefore || checkedAt < redeemedAt || checkedAt < notBefore || checkedAt >= expiresAt || redeemedAt >= expiresAt) {
    throw storageError("Stored redemption timestamp is outside its signed validity interval.");
  }
}

