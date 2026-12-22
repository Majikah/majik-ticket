import type { TicketUsagePolicy, TicketValidity } from "../domain/validity.js";
import type { TicketDigest } from "../identity/digests.js";
import type { AuthorityId, RedemptionId, TicketId, VerifierId } from "../identity/ids.js";

/** Input to the store's atomic check-and-consume operation. */
export interface RedemptionConsumeRequest {
  readonly authorityId: AuthorityId;
  readonly ticketId: TicketId;
  /** Canonical SHA3-512 digest of the signed MJKTIX V1 payload; display metadata is excluded. */
  readonly ticketDigest: TicketDigest;
  readonly redemptionId: RedemptionId;
  readonly verifierId: VerifierId;
  readonly usage: TicketUsagePolicy;
  /** Exact signed validity snapshot used to validate the redemption timestamp. */
  readonly validity: TicketValidity;
  /** Timestamp fixed by the caller's persisted redemption attempt. */
  readonly redeemedAt: string;
  /** Current injected-clock timestamp for this consume invocation; unlike redeemedAt it changes on retry. */
  readonly checkedAt: string;
}

/**
 * Store result. An exact retry is a successful idempotent result; reusing an
 * ID with different stable request content is a conflict, never a fresh use.
 * Implementations must resolve an existing ID before applying current-time
 * expiry checks, and must ignore checkedAt when comparing the persisted intent.
 */
export type RedemptionStoreResult =
  | {
      readonly status: "redeemed";
      readonly ordinal: number;
      readonly remainingUses: number | null;
      readonly replayed: boolean;
    }
  | { readonly status: "duplicate"; readonly remainingUses: number | null }
  | { readonly status: "exhausted"; readonly remainingUses: number | null }
  | { readonly status: "conflict"; readonly reason: string };

/**
 * Persistence port only. Implementations must atomically enforce the signed
 * allowance and redemption-ID uniqueness within their documented coordination
 * scope. For a new ID they must validate checkedAt against the signed validity
 * window inside the atomic operation. For an existing ID they must first compare
 * the stable request fields and return the original commit on an exact retry,
 * even when the ticket has since expired. They must not claim global uniqueness
 * across disconnected stores.
 */
export interface RedemptionStore {
  consume(request: RedemptionConsumeRequest): Promise<RedemptionStoreResult>;
}
