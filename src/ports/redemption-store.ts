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
}

/**
 * Store result. An exact retry is a successful idempotent result; reusing an
 * ID with different request content is a conflict, never a fresh use.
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
 * scope. They must not claim global uniqueness across disconnected stores.
 */
export interface RedemptionStore {
  consume(request: RedemptionConsumeRequest): Promise<RedemptionStoreResult>;
}
