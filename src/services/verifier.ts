import { OperationNotImplementedError } from "../errors/errors.js";
import type { MajikTicketDocument } from "../domain/ticket-document.js";
import type { TicketVerificationResult } from "../domain/results.js";

/** Inputs supplied by a scanner/application for eligibility evaluation. */
export interface TicketVerificationContext {
  readonly profileContext?: unknown;
  readonly verifierId?: string;
  readonly now?: Date;
}

/** Verification implementation port for the Phase 4 trust/crypto workflow. */
export interface TicketVerifierPort {
  verify(
    ticket: MajikTicketDocument,
    context?: TicketVerificationContext,
  ): Promise<TicketVerificationResult>;
}

/** Stateless verifier façade; it never mutates redemption state. */
export class MajikTicketVerifier {
  constructor(private readonly implementation?: TicketVerifierPort) {}

  async verify(
    ticket: MajikTicketDocument,
    context?: TicketVerificationContext,
  ): Promise<TicketVerificationResult> {
    if (!this.implementation) throw new OperationNotImplementedError("ticket verification");
    return this.implementation.verify(ticket, context);
  }
}
