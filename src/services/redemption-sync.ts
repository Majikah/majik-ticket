import type { TicketRedemptionReceipt } from "../domain/redemption-receipt.js";
import type { RedemptionReceiptSyncStore, RedemptionSyncTransport } from "../ports/redemption-sync.js";
import { reconcileRedemptionReceipts, type RedemptionMergeConflict } from "./redemption-reconciliation.js";
import { parseTicketRedemptionReceipt } from "../protocol/v1/redemption-receipt.js";

export interface RedemptionSyncResult {
  readonly status: "synchronized" | "conflict";
  readonly peerId: string;
  readonly pulled: number;
  readonly imported: number;
  readonly alreadyPresent: number;
  readonly pushed: number;
  readonly nextCursor?: string;
  readonly conflicts: readonly RedemptionMergeConflict[];
  readonly rejectedByPeer: readonly { readonly digest: string; readonly reason: string }[];
}

/**
 * Reconcile receipt histories before exchanging them with an optional transport.
 *
 * The coordinator is transport-neutral. A local-network or cloud adapter must
 * authenticate its peer, protect the channel, and enforce its own authorization.
 */
export class RedemptionSyncService {
  readonly #store: RedemptionReceiptSyncStore;
  readonly #transport: RedemptionSyncTransport;
  readonly #verifyReceipt: (receipt: TicketRedemptionReceipt) => Promise<boolean>;
  readonly #verifyTicketBinding: (receipt: TicketRedemptionReceipt) => Promise<boolean>;
  readonly #maxBatchSize: number;

  constructor(options: {
    readonly store: RedemptionReceiptSyncStore;
    readonly transport: RedemptionSyncTransport;
    readonly verifyReceipt: (receipt: TicketRedemptionReceipt) => Promise<boolean>;
    readonly verifyTicketBinding: (receipt: TicketRedemptionReceipt) => Promise<boolean>;
    readonly maxBatchSize?: number;
  }) {
    this.#store = options.store;
    this.#transport = options.transport;
    this.#verifyReceipt = options.verifyReceipt;
    this.#verifyTicketBinding = options.verifyTicketBinding;
    this.#maxBatchSize = options.maxBatchSize ?? 500;
    if (!Number.isSafeInteger(this.#maxBatchSize) || this.#maxBatchSize < 1 || this.#maxBatchSize > 10_000) {
      throw new RangeError("maxBatchSize must be between 1 and 10000.");
    }
    if (!this.#transport.peerId || this.#transport.peerId.length > 256) throw new TypeError("Sync transport requires a stable bounded peerId.");
  }

  async synchronize(input: {
    readonly authorityIds: readonly string[];
    readonly cursor?: string;
  }): Promise<RedemptionSyncResult> {
    if (!Array.isArray(input.authorityIds) || input.authorityIds.length === 0 ||
        input.authorityIds.length > 128 || input.authorityIds.some((id) => typeof id !== "string" || id.length === 0 || id.length > 256) ||
        new Set(input.authorityIds).size !== input.authorityIds.length) {
      throw new TypeError("Synchronization requires a unique, bounded set of authority IDs.");
    }
    const [localBytes, remote] = await Promise.all([
      this.#store.listReceipts(),
      this.#transport.pull({
        authorityIds: [...input.authorityIds].sort(),
        ...(input.cursor !== undefined ? { afterCursor: input.cursor } : {}),
        limit: this.#maxBatchSize,
      }),
    ]);
    if (remote.receipts.length > this.#maxBatchSize) throw new RangeError("Sync peer returned more receipts than the requested batch limit.");
    const merge = await reconcileRedemptionReceipts([...localBytes, ...remote.receipts], {
      verifyReceipt: this.#verifyReceipt,
      verifyTicketBinding: this.#verifyTicketBinding,
    });
    if (merge.status === "conflict") {
      return Object.freeze({
        status: "conflict",
        peerId: this.#transport.peerId,
        pulled: remote.receipts.length,
        imported: 0,
        alreadyPresent: 0,
        pushed: 0,
        ...(remote.nextCursor !== undefined ? { nextCursor: remote.nextCursor } : {}),
        conflicts: merge.conflicts,
        rejectedByPeer: Object.freeze([]),
      });
    }

    const localIds = new Set<string>();
    for (const bytes of localBytes) {
      const receipt = parseTicketRedemptionReceipt(bytes);
      localIds.add(receipt.payload.redemptionId);
    }
    let imported = 0;
    let alreadyPresent = 0;
    for (const bytes of merge.serializedReceipts) {
      const receipt = parseTicketRedemptionReceipt(bytes);
      if (!input.authorityIds.includes(receipt.payload.authorityId) || localIds.has(receipt.payload.redemptionId)) continue;
      const result = await this.#store.importReceipt(bytes, {
        verifyReceipt: this.#verifyReceipt,
        verifyTicketBinding: this.#verifyTicketBinding,
      });
      if (result.status === "conflict") {
        return Object.freeze({
          status: "conflict",
          peerId: this.#transport.peerId,
          pulled: remote.receipts.length,
          imported,
          alreadyPresent,
          pushed: 0,
          ...(remote.nextCursor !== undefined ? { nextCursor: remote.nextCursor } : {}),
          conflicts: Object.freeze([{
            code: "ORDINAL_COLLISION" as const,
            authorityId: receipt.payload.authorityId,
            ticketId: receipt.payload.ticketId,
            message: result.reason,
            redemptionIds: Object.freeze([result.redemptionId]),
          }]),
          rejectedByPeer: Object.freeze([]),
        });
      }
      if (result.status === "imported") imported += 1;
      else alreadyPresent += 1;
      localIds.add(receipt.payload.redemptionId);
    }

    const reconciledLocal = await this.#store.listReceipts();
    const push = await this.#transport.push({
      authorityIds: [...input.authorityIds].sort(),
      receipts: reconciledLocal.filter((bytes) => input.authorityIds.includes(parseTicketRedemptionReceipt(bytes).payload.authorityId)),
    });
    return Object.freeze({
      status: "synchronized",
      peerId: this.#transport.peerId,
      pulled: remote.receipts.length,
      imported,
      alreadyPresent,
      pushed: push.acceptedReceiptDigests.length,
      ...(remote.nextCursor !== undefined ? { nextCursor: remote.nextCursor } : {}),
      conflicts: Object.freeze([]),
      rejectedByPeer: Object.freeze(push.rejected),
    });
  }
}
