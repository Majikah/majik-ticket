import type { TicketUsagePolicy, TicketValidity } from "../domain/validity.js";
import type { TicketDigest } from "../identity/digests.js";
import type { AuthorityId, RedemptionId, TicketId, VerifierId } from "../identity/ids.js";
import type { TicketRedemptionReceipt } from "../domain/redemption-receipt.js";

/** Input to the store's atomic check-and-consume operation. */
export interface RedemptionConsumeRequest {
  readonly authorityId: AuthorityId;
  readonly ticketId: TicketId;
  /** Canonical SHA3-512 digest of the signed MJKTIX V1 payload; display metadata is excluded. */
  readonly ticketDigest: TicketDigest;
  readonly redemptionId: RedemptionId;
  readonly verifierId: VerifierId;
  readonly usage: TicketUsagePolicy;
  /** Exact signed validity snapshot used for atomic attempt/current-time validation. */
  readonly validity: TicketValidity;
  /** Timestamp fixed by the caller's persisted redemption attempt; stable across retries. */
  readonly redeemedAt: string;
  /** Current injected-clock timestamp for this consume invocation; unlike redeemedAt it changes on retry. */
  readonly checkedAt: string;
}

/** Use ordinal and remaining allowance assigned inside the store transaction. */
export interface RedemptionReceiptAllocation {
  /** One-based ordinal allocated by the store while holding its transaction lock. */
  readonly ordinal: number;
  readonly remainingUses: number | null;
}

/**
 * Called only after the store has determined that this is a new, admissible use.
 * The store must persist the returned receipt in the same durable commit as the
 * allocated ordinal before reporting success.
 */
export type RedemptionReceiptFactory = (
  allocation: RedemptionReceiptAllocation,
) => Promise<TicketRedemptionReceipt>;

/** Store result. Exact retries return the previously persisted signed receipt. */
export type RedemptionStoreResult =
  | {
      readonly status: "redeemed";
      readonly ordinal: number;
      readonly remainingUses: number | null;
      readonly replayed: boolean;
      readonly receipt: TicketRedemptionReceipt;
    }
  | { readonly status: "duplicate"; readonly remainingUses: number | null }
  | { readonly status: "exhausted"; readonly remainingUses: number | null }
  | { readonly status: "conflict"; readonly reason: string };

/**
 * Atomic persistence boundary. Implementations must resolve an existing
 * redemption ID before applying time-window checks: exact retries return the
 * original commit and receipt; altered reuse returns conflict.
 *
 * For a new ID the store must validate issuedAt <= redeemedAt <= checkedAt <
 * expiresAt, and notBefore <= both timestamps when notBefore exists, inside
 * the same transaction that allocates the ordinal and persists the receipt.
 */
export interface RedemptionStore {
  consume(
    request: RedemptionConsumeRequest,
    createReceipt: RedemptionReceiptFactory,
  ): Promise<RedemptionStoreResult>;
}
