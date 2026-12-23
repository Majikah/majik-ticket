import {
  HASH_ALGORITHM_ID,
  MajikSignatureRecordV2,
} from "@majikah/majik-signature";
import type { ExpectedSignerV2 } from "@majikah/majik-signature";
import type { KeyId } from "@majikah/majik-key";
import type {
  TicketRedemptionReceipt,
  TicketRedemptionReceiptSignerIdentity,
} from "../domain/redemption-receipt.js";
import type { TicketRedemptionReceiptVerifierResult } from "../domain/redemption-receipt-verification.js";
import type { MajikTicketErrorCode } from "../errors/errors.js";
import { MAJIK_TICKET_ERROR } from "../errors/errors.js";
import type { ClockProvider } from "../ports/clock.js";
import { SystemClockProvider } from "../ports/clock.js";
import { buildTicketRedemptionReceiptSigningBytes, validateTicketRedemptionReceipt } from "../protocol/v1/redemption-receipt.js";

const MAX_RECEIPT_CLOCK_SKEW_TOLERANCE_MS = 5 * 60 * 1000;

/** Trusted signer material must be obtained independently of the receipt bytes. */
export interface TicketRedemptionReceiptTrustedSigner {
  readonly identity: TicketRedemptionReceiptSignerIdentity;
  readonly expected: ExpectedSignerV2;
}

/** Resolves receipt signers only from independently trusted local identity data. */
export interface TicketRedemptionReceiptTrustResolver {
  /** Resolve the receipt signer and expected cryptographic key from independent trust data. */
  resolveSigner(identity: TicketRedemptionReceiptSignerIdentity): Promise<TicketRedemptionReceiptTrustedSigner | undefined>;
}

/** Offline-capable signature and identity validation for standalone receipts. */
export class MajikTicketRedemptionReceiptVerifier {
  readonly #trustResolver: TicketRedemptionReceiptTrustResolver;
  readonly #clock: ClockProvider;
  readonly #clockSkewToleranceMs: number;

  /** Configure receipt verification with a trusted signer resolver and clock. */
  /** Configure receipt verification with independently trusted signers and a clock. */
  constructor(options: {
    readonly trustResolver: TicketRedemptionReceiptTrustResolver;
    readonly clock?: ClockProvider;
    readonly clockSkewToleranceMs?: number;
  }) {
    this.#trustResolver = options.trustResolver;
    this.#clock = options.clock ?? new SystemClockProvider();
    const skew = options.clockSkewToleranceMs ?? 0;
    if (!Number.isSafeInteger(skew) || skew < 0 || skew > MAX_RECEIPT_CLOCK_SKEW_TOLERANCE_MS) {
      throw new RangeError("Receipt clock-skew tolerance must be an integer between zero and five minutes.");
    }
    this.#clockSkewToleranceMs = skew;
  }

  /** Verify receipt structure, signature, signer authorization, and validity at the injected time. */
  async verify(receipt: TicketRedemptionReceipt): Promise<TicketRedemptionReceiptVerifierResult> {
    try {
      validateTicketRedemptionReceipt(receipt);
      const now = this.#clock.now();
      if (!(now instanceof Date) || !Number.isFinite(now.getTime())) {
        throw new TypeError("Receipt verification clock must return a valid Date.");
      }
      const redeemedAt = Date.parse(receipt.payload.redeemedAt);
      if (redeemedAt > now.getTime() + this.#clockSkewToleranceMs) {
        return Object.freeze({
          status: "invalid",
          reasonCode: MAJIK_TICKET_ERROR.REDEMPTION_NOT_AUTHORIZED,
          message: "Receipt timestamp is in the future beyond the configured clock-skew tolerance.",
        });
      }
      const trusted = await this.#trustResolver.resolveSigner(receipt.payload.signer);
      if (!trusted) {
        return Object.freeze({
          status: "untrusted",
          reasonCode: MAJIK_TICKET_ERROR.UNTRUSTED_AUTHORITY,
          message: "Receipt signer is not present in independently provisioned receipt trust.",
        });
      }
      if (!sameIdentity(trusted.identity, receipt.payload.signer)) {
        return Object.freeze({
          status: "untrusted",
          reasonCode: MAJIK_TICKET_ERROR.UNTRUSTED_AUTHORITY,
          message: "Resolved receipt signer identity does not match the signed receipt identity.",
        });
      }
      if (
        trusted.expected.signerId !== receipt.payload.signer.keyFingerprint ||
        !sameAlgorithms(trusted.expected.keys.map((key) => key.id), receipt.payload.signer.algorithms)
      ) {
        return Object.freeze({
          status: "untrusted",
          reasonCode: MAJIK_TICKET_ERROR.ALGORITHM_POLICY_MISMATCH,
          message: "Receipt trust descriptor does not provide the exact signer fingerprint and algorithm set.",
        });
      }
      const record = MajikSignatureRecordV2.fromCBOR(receipt.signature.value as Uint8Array);
      const verification = await MajikSignatureRecordV2.verify(
        buildTicketRedemptionReceiptSigningBytes(receipt.payload),
        record,
        trusted.expected,
        {
          requiredAlgorithms: [...receipt.payload.signer.algorithms] as KeyId[],
          now: new Date(now.getTime() + this.#clockSkewToleranceMs),
        },
      );
      if (!verification.valid) {
        return Object.freeze({
          status: "invalid",
          reasonCode: MAJIK_TICKET_ERROR.INVALID_SIGNATURE,
          message: verification.reason ?? "Receipt signature failed Majik Signature V2 verification.",
        });
      }
      return Object.freeze({ status: "valid", receipt });
    } catch (cause) {
      const code: MajikTicketErrorCode = cause instanceof Error && "code" in cause
        ? (cause as { code: MajikTicketErrorCode }).code
        : MAJIK_TICKET_ERROR.INVALID_SIGNATURE;
      return Object.freeze({
        status: "invalid",
        reasonCode: code,
        message: cause instanceof Error ? cause.message : "Receipt validation failed.",
      });
    }
  }
}

function sameAlgorithms(left: readonly string[], right: readonly string[]): boolean {
  const a = [...left].sort();
  const b = [...right].sort();
  return a.length === b.length && a.every((value, index) => value === b[index]);
}

function sameIdentity(
  left: TicketRedemptionReceiptSignerIdentity,
  right: TicketRedemptionReceiptSignerIdentity,
): boolean {
  return left.signerId === right.signerId &&
    left.keyId === right.keyId &&
    left.keyFingerprint === right.keyFingerprint &&
    sameAlgorithms(left.algorithms, right.algorithms);
}
