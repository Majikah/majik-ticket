import { MAJIK_TICKET_ERROR, TicketRedemptionError } from "../errors/errors.js";
import type { FinalizedTicket } from "../domain/ticket-document.js";
import type { RedemptionResult, ValidTicketVerificationResult } from "../domain/results.js";
import type { ClockProvider } from "../ports/clock.js";
import { SystemClockProvider } from "../ports/clock.js";
import type { RedemptionStore } from "../ports/redemption-store.js";
import type { IdentifierProvider, VerifierId } from "../identity/ids.js";
import { CryptoIdentifierProvider } from "../identity/ids.js";

/**
 * Stateful redemption boundary. A successful verification result is required
 * before the atomic store operation is reached.
 */
export class MajikTicketRedeemer {
  readonly #store: RedemptionStore;
  readonly #clock: ClockProvider;
  readonly #identifiers: IdentifierProvider;

  constructor(options: {
    readonly store: RedemptionStore;
    readonly clock?: ClockProvider;
    readonly identifiers?: IdentifierProvider;
  }) {
    this.#store = options.store;
    this.#clock = options.clock ?? new SystemClockProvider();
    this.#identifiers = options.identifiers ?? new CryptoIdentifierProvider();
  }

  async redeem(
    ticket: FinalizedTicket,
    verification: ValidTicketVerificationResult,
    verifierId: VerifierId,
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

    try {
      const result = await this.#store.consume({
        ticketId: ticket.ticketId,
        redemptionId: this.#identifiers.createRedemptionId(),
        verifierId,
        usage: ticket.usage,
        redeemedAt: now.toISOString(),
      });
      if (result.status === "redeemed") {
        return Object.freeze({
          status: "redeemed",
          ticketId: ticket.ticketId,
          redemptionId: this.#identifiers.createRedemptionId(),
          verifierId,
          redeemedAt: now.toISOString(),
          remainingUses: result.remainingUses,
        });
      }
      return Object.freeze({
        status: result.status,
        ticketId: ticket.ticketId,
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
