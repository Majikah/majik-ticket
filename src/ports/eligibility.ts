import type { MajikTicketDocument } from "../domain/ticket-document.js";
import type { TicketAuthorizationResult } from "../domain/results.js";
import type { AuthorityContextSnapshot } from "./authority-context.js";
import type { VerifierId } from "../identity/ids.js";
import type { AuthorityKeyFingerprint } from "../identity/digests.js";

/** Authenticated context supplied to profile- and deployment-specific checks. */
export interface TicketEligibilityContext {
  readonly now: Date;
  readonly verifierId?: VerifierId;
  /** Authenticated public fingerprint of the person presenting a bound-holder ticket. */
  readonly holderPublicKeyFingerprint?: AuthorityKeyFingerprint;
  /** Caller-supplied gate, venue, route, queue, resource, or other context. */
  readonly callerContext?: unknown;
  /** Independently resolved authority context, when the ticket references it. */
  readonly authorityContext?: AuthorityContextSnapshot;
}

/**
 * Evaluates profile-specific and caller-supplied eligibility after the core
 * cryptographic, signer-policy, validity, and status checks have succeeded.
 */
export interface TicketEligibilityEvaluator {
  evaluate(
    ticket: MajikTicketDocument,
    context: TicketEligibilityContext,
  ): Promise<TicketAuthorizationResult>;
}
