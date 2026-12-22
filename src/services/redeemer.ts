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

/** Options for composing redemption with application-defined ticket profiles. */
export interface MajikTicketRedeemerOptions {
  readonly store: RedemptionStore;
  readonly clock?: ClockProvider;
  readonly identifiers?: IdentifierProvider;
  /** Must match the profile registry used by the ticket verifier for custom profiles. */
  readonly profiles?: TicketProfileRegistry;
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

  constructor(options: MajikTicketRedeemerOptions) {
    this.#store = options.store;
    this.#clock = options.clock ?? new SystemClockProvider();
    this.#identifiers = options.identifiers ?? new CryptoIdentifierProvider();
    this.#profiles = options.profiles ?? createDefaultTicketProfileRegistry();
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

    const issuedAt = Date.parse(ticket.validity.issuedAt);
    const notBefore = ticket.validity.notBefore === undefined
      ? issuedAt
      : Date.parse(ticket.validity.notBefore);
    const expiresAt = Date.parse(ticket.validity.expiresAt);
    if (nowMs < issuedAt || nowMs < notBefore) {
      throw new TicketRedemptionError(
        "Ticket is not yet valid at the redemption time.",
        MAJIK_TICKET_ERROR.NOT_YET_VALID,
      );
    }
    if (nowMs >= expiresAt) {
      throw new TicketRedemptionError(
        "Ticket has expired before redemption.",
        MAJIK_TICKET_ERROR.TICKET_EXPIRED,
      );
    }

    const redemptionAttempt = attempt ?? Object.freeze({
      redemptionId: parseRedemptionId(this.#identifiers.createRedemptionId()),
      redeemedAt: now.toISOString(),
    });
    let redeemedAtMs: number;
    try {
      parseRedemptionId(redemptionAttempt.redemptionId);
      assertCanonicalUtcTimestamp(redemptionAttempt.redeemedAt, "redemptionAttempt.redeemedAt");
      redeemedAtMs = Date.parse(redemptionAttempt.redeemedAt);
    } catch (cause) {
      throw new TicketRedemptionError(
        "Redemption attempt identity or timestamp is invalid.",
        MAJIK_TICKET_ERROR.REDEMPTION_NOT_AUTHORIZED,
        cause,
      );
    }
    if (
      redeemedAtMs > nowMs ||
      redeemedAtMs < issuedAt ||
      redeemedAtMs < notBefore ||
      redeemedAtMs >= expiresAt ||
      redeemedAtMs < Date.parse(verification.verifiedAt)
    ) {
      throw new TicketRedemptionError(
        "The persisted redemption attempt timestamp is outside the verified ticket window.",
        redeemedAtMs >= expiresAt
          ? MAJIK_TICKET_ERROR.TICKET_EXPIRED
          : redeemedAtMs < notBefore || redeemedAtMs < issuedAt
            ? MAJIK_TICKET_ERROR.NOT_YET_VALID
            : MAJIK_TICKET_ERROR.REDEMPTION_NOT_AUTHORIZED,
      );
    }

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
