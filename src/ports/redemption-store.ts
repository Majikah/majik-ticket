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
  /** Exact signed validity snapshot used for atomic attempt/current-time validation. */
  readonly validity: TicketValidity;
  /** Timestamp fixed by the caller's persisted redemption attempt; stable across retries. */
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
 * scope. They must first resolve an existing redemption ID: compare all stable
 * request fields (excluding checkedAt) and return the original commit for an
 * exact retry before applying any time-window checks. This preserves retries
 * after expiry or local clock adjustment.
 *
 * For a new ID, validate both redeemedAt and checkedAt against the signed
 * validity window inside the atomic operation. Require issuedAt <= redeemedAt
 * <= checkedAt < expiresAt, and, when present, notBefore <= redeemedAt and
 * notBefore <= checkedAt. The expiresAt boundary is exclusive. They must not
 * claim global uniqueness across disconnected stores.
 */
export interface RedemptionStore {
  consume(request: RedemptionConsumeRequest): Promise<RedemptionStoreResult>;
}
