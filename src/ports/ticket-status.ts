import type { AuthorityId, TicketId } from "../identity/ids.js";

/**
 * Authenticated offline status evidence for a single ticket.
 *
 * A resolver may return "active" or "revoked" only after it has validated the
 * status evidence against authority trust material provisioned independently
 * of the ticket. Signature / manifest verification and lifecycle policy remain
 * responsibilities of the host trust integration (Phase 6).
 */
export type TicketStatusResolution =
  | {
      readonly status: "active";
      readonly authorityId: AuthorityId;
      readonly ticketId: TicketId;
      readonly statusVersion: string;
      readonly checkedAt: string;
      readonly validUntil: string;
    }
  | {
      readonly status: "revoked";
      readonly authorityId: AuthorityId;
      readonly ticketId: TicketId;
      readonly statusVersion: string;
      readonly checkedAt: string;
      readonly validUntil: string;
      readonly revokedAt: string;
      readonly reason?: string;
    }
  | {
      readonly status: "missing";
      readonly reason: string;
    }
  | {
      readonly status: "stale";
      readonly reason: string;
    }
  | {
      readonly status: "invalid";
      readonly reason: string;
    };

/** Resolve current authenticated status from a locally provisioned cache. */
export interface TicketStatusResolver {
  resolveStatus(
    authorityId: AuthorityId,
    ticketId: TicketId,
    now: string,
  ): Promise<TicketStatusResolution>;
}
