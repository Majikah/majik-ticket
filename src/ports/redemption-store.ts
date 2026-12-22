import type { TicketUsagePolicy } from "../domain/validity.js";
import type { RedemptionId, TicketId, VerifierId } from "../identity/ids.js";

/** Input to the store's atomic check-and-consume operation. */
export interface RedemptionConsumeRequest {
  readonly ticketId: TicketId;
  readonly redemptionId: RedemptionId;
  readonly verifierId: VerifierId;
  readonly usage: TicketUsagePolicy;
  readonly redeemedAt: string;
}

/** Store result; a successful implementation must commit the use atomically. */
export type RedemptionStoreResult =
  | { readonly status: "redeemed"; readonly remainingUses: number | null }
  | { readonly status: "duplicate"; readonly remainingUses: number | null }
  | { readonly status: "exhausted"; readonly remainingUses: number | null };

/**
 * Persistence port only. MajikTicket does not ship a database or claim global
 * uniqueness across scanners that do not share this store.
 */
export interface RedemptionStore {
  consume(request: RedemptionConsumeRequest): Promise<RedemptionStoreResult>;
}
