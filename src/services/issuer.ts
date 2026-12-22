import { OperationNotImplementedError, ProviderUnavailableError } from "../errors/errors.js";
import type { MajikTicketDraft } from "../domain/draft.js";
import type { FinalizedTicket } from "../domain/ticket-document.js";
import type { PendingTicket } from "../domain/proofs.js";
import type { SignerId } from "../identity/ids.js";

/** Issuance operations implemented by the Phase 3 cryptographic workflow. */
export interface TicketIssuerPort {
  issue(draft: MajikTicketDraft): Promise<PendingTicket>;
  collectSignature(pending: PendingTicket, signerId: SignerId): Promise<PendingTicket>;
  finalize(pending: PendingTicket): Promise<FinalizedTicket>;
}

/**
 * Public issuer service boundary. It delegates to an injected implementation
 * and fails explicitly when the Phase 3 signing workflow is not configured.
 */
export class MajikTicketIssuer {
  constructor(private readonly implementation?: TicketIssuerPort) {}

  issue(draft: MajikTicketDraft): Promise<PendingTicket> {
    return this.#require("issue").issue(draft);
  }

  collectSignature(pending: PendingTicket, signerId: SignerId): Promise<PendingTicket> {
    return this.#require("collectSignature").collectSignature(pending, signerId);
  }

  finalize(pending: PendingTicket): Promise<FinalizedTicket> {
    return this.#require("finalize").finalize(pending);
  }

  #require(operation: string): TicketIssuerPort {
    if (!this.implementation) throw new OperationNotImplementedError(`ticket issuer ${operation}`);
    return this.implementation;
  }
}
