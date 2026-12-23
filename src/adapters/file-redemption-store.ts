import { randomUUID } from "node:crypto";
import { hostname } from "node:os";
import { dirname, resolve } from "node:path";
import { promises as fs } from "node:fs";
import type {
  RedemptionLedgerCheckpoint,
  RedemptionReceiptImportResult,
  TicketRedemptionReceipt,
} from "../core/domain/redemption-receipt.js";
import { parseRedemptionId } from "../core/identity/ids.js";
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
import { isPlainRecord } from "../core/validation/common.js";
import type { LedgerState } from "./file-redemption-ledger.js";
import {
  MAX_LEDGER_BYTES,
  appendRecord,
  assertImportedRequestTimeWindow,
  assertNewRequestTimeWindow,
  assertReceiptMatchesRequest,
  assertTicketLedgerConsistency,
  canonicalJson,
  checkpointOf,
  createEmptyLedger,
  decodeLedgerSnapshot,
  hashAtRevision,
  maximumRedemptions,
  normalizeRequest,
  parseReceiptBase64,
  recordsForTicket,
  remainingAfterUse,
  serializeLedgerSnapshot,
  stableRequest,
  storageError,
  validateCheckpoint,
} from "./file-redemption-ledger.js";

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

  /** Open a same-host file-backed redemption ledger with exclusive atomic updates. */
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

  /** Atomically check usage and persist a signed receipt, preserving exact retry behavior. */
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
   * Imports into this ledger are ordered: the next receipt for a ticket must be
   * the next ordinal. Callers can reconcile complete histories with
   * reconcileRedemptionReceipts and exchange batches with RedemptionSyncService;
   * those services do not provide global atomicity or peer authentication.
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
      value: serializeLedgerSnapshot(state),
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
    // Preserve the no-op behavior when there is no lock to recover. The
    // exclusive recovery guard below serializes every subsequent inspection.
    try {
      await fs.lstat(this.lockPath);
    } catch (error) {
      if (isNodeError(error) && error.code === "ENOENT") return;
      throw storageError("Unable to inspect redemption lock.", error);
    }

    const releaseRecoveryGuard = await this.#acquireRecoveryGuard();
    try {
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
    } finally {
      await releaseRecoveryGuard();
    }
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

  async #acquireRecoveryGuard(): Promise<() => Promise<void>> {
    const recoveryPath = this.lockPath + ".recovery";
    const token = randomUUID();
    let handle: Awaited<ReturnType<typeof fs.open>>;

    try {
      handle = await fs.open(recoveryPath, "wx", 0o600);
    } catch (error) {
      if (await isLockContentionError(error, recoveryPath)) {
        throw storageError(
          "Another stale-lock recovery operation already owns the recovery guard.",
          error,
        );
      }
      throw storageError("Unable to acquire the stale-lock recovery guard.", error);
    }

    try {
      await handle.writeFile(JSON.stringify({
        pid: process.pid,
        hostname: hostname(),
        token,
        createdAt: new Date().toISOString(),
      }));
      await handle.sync();
    } catch (error) {
      await handle.close().catch(() => undefined);
      try {
        await fs.unlink(recoveryPath);
      } catch {
        // Preserve the initialization failure; an operator can inspect a
        // leftover guard if cleanup itself is not possible.
      }
      throw storageError("Unable to initialize the stale-lock recovery guard.", error);
    }
    await handle.close();

    return async () => {
      try {
        const current = JSON.parse(await fs.readFile(recoveryPath, "utf8")) as { token?: unknown };
        if (current.token === token) await fs.unlink(recoveryPath);
      } catch (error) {
        if (!(isNodeError(error) && error.code === "ENOENT")) {
          throw storageError("Unable to release the stale-lock recovery guard.", error);
        }
      }
    };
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
    const bytes = serializeLedgerSnapshot(state);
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

