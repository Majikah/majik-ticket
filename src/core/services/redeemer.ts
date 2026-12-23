import { MAJIK_TICKET_ERROR, TicketRedemptionError } from "../errors/errors.js";
import type { FinalizedTicket } from "../domain/ticket-document.js";
import type {
  RedemptionResult,
  TicketRedemptionAttempt,
  ValidTicketVerificationResult,
} from "../domain/results.js";
import type { ClockProvider } from "../ports/clock.js";
import { SystemClockProvider } from "../ports/clock.js";
import type { RedemptionStore } from "../ports/redemption-store.js";
import type { IdentifierProvider, VerifierId } from "../identity/ids.js";
import { CryptoIdentifierProvider, parseRedemptionId, parseVerifierId } from "../identity/ids.js";
import { isTicketDigest } from "../identity/digests.js";
import type { TicketDigest } from "../identity/digests.js";
import { buildCanonicalTicketPayloadDigest } from "../protocol/v1/wire.js";
import type { TicketProfileRegistry } from "../profiles/registry.js";
import { createDefaultTicketProfileRegistry } from "../profiles/registry.js";
import { assertCanonicalUtcTimestamp } from "../validation/common.js";
import type { TicketRedemptionReceiptSigner } from "../ports/redemption-receipt-signer.js";
import {
  TICKET_REDEMPTION_RECEIPT_SCHEMA,
  TICKET_REDEMPTION_RECEIPT_VERSION,
  TICKET_REDEMPTION_RECEIPT_PURPOSE,
} from "../domain/redemption-receipt.js";
import { buildTicketRedemptionReceiptSigningBytes } from "../protocol/v1/redemption-receipt.js";

/** Options for composing redemption with application-defined ticket profiles. */
export interface MajikTicketRedeemerOptions {
  readonly store: RedemptionStore;
  readonly clock?: ClockProvider;
  readonly identifiers?: IdentifierProvider;
  /** Must match the profile registry used by the ticket verifier for custom profiles. */
  readonly profiles?: TicketProfileRegistry;
  /** Local operator key used to sign every newly committed redemption receipt. */
  readonly receiptSigner: TicketRedemptionReceiptSigner;
}

/**
 * Stateful redemption boundary. A successful verification result is required
 * before the atomic store operation is reached. The canonical payload digest
 * is recomputed so a same-ID ticket with altered signed claims cannot reuse a
 * verification result.
 */
export class MajikTicketRedeemer {
  readonly #store: RedemptionStore;
  readonly #clock: ClockProvider;
  readonly #identifiers: IdentifierProvider;
  readonly #profiles: TicketProfileRegistry;
  readonly #receiptSigner: TicketRedemptionReceiptSigner;

  /** Configure redemption with a durable store and a receipt-signing provider. */
  constructor(options: MajikTicketRedeemerOptions) {
    this.#store = options.store;
    this.#clock = options.clock ?? new SystemClockProvider();
    this.#identifiers = options.identifiers ?? new CryptoIdentifierProvider();
    this.#profiles = options.profiles ?? createDefaultTicketProfileRegistry();
    this.#receiptSigner = options.receiptSigner;
  }

  /**
   * Create a stable operation ID and timestamp before redemption. Persist this
   * exact attempt in the host application when retry after an uncertain store
   * response may be required; pass the same value to every retry.
   */
  createAttempt(): TicketRedemptionAttempt {
    const now = this.#clock.now();
    if (!(now instanceof Date) || !Number.isFinite(now.getTime())) {
      throw new TicketRedemptionError("Clock provider returned an invalid date.");
    }
    return Object.freeze({
      redemptionId: parseRedemptionId(this.#identifiers.createRedemptionId()),
      redeemedAt: now.toISOString(),
    });
  }

  /** Atomically consume one use after checking that verification applies to this ticket. */
  async redeem(
    ticket: FinalizedTicket,
    verification: ValidTicketVerificationResult,
    verifierId: VerifierId,
    attempt?: TicketRedemptionAttempt,
  ): Promise<RedemptionResult> {
    if (verification.status !== "valid" || verification.eligible !== true) {
      throw new TicketRedemptionError(
        "Redemption requires a successful verification result.",
        MAJIK_TICKET_ERROR.REDEMPTION_NOT_AUTHORIZED,
      );
    }
    if (verification.ticketId !== ticket.ticketId) {
      throw new TicketRedemptionError(
        "Verification result belongs to a different ticket.",
        MAJIK_TICKET_ERROR.REDEMPTION_NOT_AUTHORIZED,
      );
    }

    const now = this.#clock.now();
    if (!(now instanceof Date) || !Number.isFinite(now.getTime())) {
      throw new TicketRedemptionError("Clock provider returned an invalid date.");
    }
    const nowMs = now.getTime();

    try {
      assertCanonicalUtcTimestamp(verification.verifiedAt, "verification.verifiedAt");
    } catch (cause) {
      throw new TicketRedemptionError(
        "Verification result contains an invalid verification timestamp.",
        MAJIK_TICKET_ERROR.REDEMPTION_NOT_AUTHORIZED,
        cause,
      );
    }
    if (Date.parse(verification.verifiedAt) > nowMs) {
      throw new TicketRedemptionError(
        "A future-dated verification result cannot authorize redemption.",
        MAJIK_TICKET_ERROR.REDEMPTION_NOT_AUTHORIZED,
      );
    }

    let ticketDigest: TicketDigest;
    try {
      ticketDigest = buildCanonicalTicketPayloadDigest(ticket.toData(), this.#profiles);
    } catch (cause) {
      throw new TicketRedemptionError(
        "The ticket's canonical payload digest could not be recomputed.",
        MAJIK_TICKET_ERROR.REDEMPTION_NOT_AUTHORIZED,
        cause,
      );
    }
    if (!isTicketDigest(verification.payloadDigest) || !verification.payloadDigest.equals(ticketDigest)) {
      throw new TicketRedemptionError(
        "Verification result is not bound to this ticket's exact canonical payload.",
        MAJIK_TICKET_ERROR.REDEMPTION_NOT_AUTHORIZED,
      );
    }

    const redemptionAttempt = attempt ?? Object.freeze({
      redemptionId: parseRedemptionId(this.#identifiers.createRedemptionId()),
      redeemedAt: now.toISOString(),
    });
    try {
      parseRedemptionId(redemptionAttempt.redemptionId);
      assertCanonicalUtcTimestamp(redemptionAttempt.redeemedAt, "redemptionAttempt.redeemedAt");
    } catch (cause) {
      throw new TicketRedemptionError(
        "Redemption attempt identity or timestamp is invalid.",
        MAJIK_TICKET_ERROR.REDEMPTION_NOT_AUTHORIZED,
        cause,
      );
    }

    // Keep time-window enforcement inside the atomic store operation. The store
    // must resolve an existing redemption ID before evaluating checkedAt or
    // redeemedAt, so an exact retry remains replayable after expiry or a clock
    // adjustment. For a new ID, the store validates both timestamps against
    // the signed validity window before allocating a redemption ordinal.

    const trustedVerifierId = parseVerifierId(verifierId);
    try {
      const result = await this.#store.consume({
        authorityId: ticket.authorityId,
        ticketId: ticket.ticketId,
        ticketDigest,
        redemptionId: redemptionAttempt.redemptionId,
        verifierId: trustedVerifierId,
        usage: ticket.usage,
        validity: ticket.validity,
        redeemedAt: redemptionAttempt.redeemedAt,
        checkedAt: now.toISOString(),
      }, async ({ ordinal }) => {
        const signer = this.#receiptSigner.identity;
        const payload = Object.freeze({
          schema: TICKET_REDEMPTION_RECEIPT_SCHEMA,
          version: TICKET_REDEMPTION_RECEIPT_VERSION,
          authorityId: ticket.authorityId,
          ticketId: ticket.ticketId,
          ticketDigest,
          redemptionId: redemptionAttempt.redemptionId,
          verifierId: trustedVerifierId,
          ordinal,
          redeemedAt: redemptionAttempt.redeemedAt,
          usage: ticket.usage,
          validity: ticket.validity,
          signer,
        });
        const signingBytes = buildTicketRedemptionReceiptSigningBytes(payload);
        const signature = await this.#receiptSigner.sign({
          purpose: TICKET_REDEMPTION_RECEIPT_PURPOSE,
          payload: signingBytes,
          timestamp: redemptionAttempt.redeemedAt,
          requiredAlgorithms: signer.algorithms,
        });
        return Object.freeze({ payload, signature });
      });
      if (result.status === "redeemed") {
        return Object.freeze({
          status: "redeemed",
          ticketId: ticket.ticketId,
          ticketDigest,
          redemptionId: redemptionAttempt.redemptionId,
          verifierId: trustedVerifierId,
          redeemedAt: redemptionAttempt.redeemedAt,
          ordinal: result.ordinal,
          remainingUses: result.remainingUses,
          replayed: result.replayed,
          receipt: result.receipt,
        });
      }
      if (result.status === "conflict") {
        return Object.freeze({
          status: "conflict",
          ticketId: ticket.ticketId,
          redemptionId: redemptionAttempt.redemptionId,
          reasonCode: MAJIK_TICKET_ERROR.REDEMPTION_ID_CONFLICT,
        });
      }
      return Object.freeze({
        status: result.status,
        ticketId: ticket.ticketId,
        redemptionId: redemptionAttempt.redemptionId,
        reasonCode: result.status === "duplicate"
          ? MAJIK_TICKET_ERROR.DUPLICATE_REDEMPTION
          : MAJIK_TICKET_ERROR.REDEMPTION_EXHAUSTED,
        remainingUses: result.remainingUses,
      });
    } catch (error) {
      if (error instanceof TicketRedemptionError) throw error;
      throw new TicketRedemptionError("Redemption store operation failed.", MAJIK_TICKET_ERROR.REDEMPTION_STORE_ERROR, error);
    }
  }
}
