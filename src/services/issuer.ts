import { OperationNotImplementedError, ProviderUnavailableError } from "../errors/errors.js";
import type { MajikTicketDraft } from "../domain/draft.js";
import type { FinalizedTicket } from "../domain/ticket-document.js";
import type { PendingTicket } from "../domain/proofs.js";
import type { SignerId } from "../identity/ids.js";

/**
 * JSON-safe, public-evidence-only checkpoint for a resumable V1 issuance.
 * It contains ticket claims and public proof artifacts, never private signing
 * material. It is copyable and does not itself provide replay/clone protection;
 * hosts must retain one authoritative copy and enforce ticket-ID uniqueness.
 */
export interface TicketIssuanceSession {
  readonly schema: "MJKTIX-ISSUANCE-SESSION";
  readonly version: 1;
  readonly issuedAt: string;
  readonly draft: Readonly<Record<string, unknown>>;
  readonly signatureEnvelope: Readonly<Record<string, unknown>>;
  readonly signerProofs: readonly Readonly<Record<string, unknown>>[];
}

/** Issuance operations implemented by the Phase 3 cryptographic workflow. */
export interface TicketIssuerPort {
  issue(draft: MajikTicketDraft): Promise<PendingTicket>;
  collectSignature(pending: PendingTicket, signerId: SignerId): Promise<PendingTicket>;
  finalize(pending: PendingTicket): Promise<FinalizedTicket>;
  /** Export a pending handle without exporting or serializing private key material. */
  exportPending?(pending: PendingTicket): TicketIssuanceSession;
  /** Restore a session only after re-resolving current authority trust and verifying every stored proof. */
  restorePending?(session: unknown): Promise<PendingTicket>;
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

  exportPending(pending: PendingTicket): TicketIssuanceSession {
    const implementation = this.#require("exportPending");
    if (!implementation.exportPending) throw new OperationNotImplementedError("persistent ticket issuance session export");
    return implementation.exportPending(pending);
  }

  restorePending(session: unknown): Promise<PendingTicket> {
    const implementation = this.#require("restorePending");
    if (!implementation.restorePending) throw new OperationNotImplementedError("persistent ticket issuance session restore");
    return implementation.restorePending(session);
  }

  #require(operation: string): TicketIssuerPort {
    if (!this.implementation) throw new OperationNotImplementedError(`ticket issuer ${operation}`);
    return this.implementation;
  }
}
