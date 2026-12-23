import { MajikKey } from "@majikah/majik-key";
import {
  HASH_ALGORITHM_ID,
  MajikSignature,
  resolveSignatureAlgorithms,
} from "@majikah/majik-signature";
import type { KeyId } from "@majikah/majik-key";
import type {
  TicketRedemptionReceiptSignerIdentity,
} from "../core/domain/redemption-receipt.js";
import type {
  TicketRedemptionReceiptSigner,
  TicketRedemptionReceiptSigningRequest,
} from "../core/ports/redemption-receipt-signer.js";
import { ProviderUnavailableError, MajikTicketValidationError, MAJIK_TICKET_ERROR } from "../core/errors/errors.js";
import { ticketRedemptionReceiptContentType } from "../core/protocol/v1/redemption-receipt.js";

/** Majik Key-backed local signing adapter for V1 redemption receipts. */
export class MajikKeyRedemptionReceiptSigner implements TicketRedemptionReceiptSigner {
  readonly identity: TicketRedemptionReceiptSignerIdentity;
  readonly #key: MajikKey;

  /** Bind a receipt signer identity to the matching unlocked Majik Key account. */
  constructor(options: {
    readonly key: MajikKey;
    readonly identity: TicketRedemptionReceiptSignerIdentity;
  }) {
    if (!(options.key instanceof MajikKey)) throw new TypeError("A MajikKey handle is required.");
    if (options.key.fingerprint !== options.identity.keyFingerprint) {
      throw new MajikTicketValidationError(
        "Receipt signer fingerprint does not match the configured MajikKey.",
        "identity.keyFingerprint",
        MAJIK_TICKET_ERROR.UNTRUSTED_AUTHORITY,
      );
    }
    this.#key = options.key;
    this.identity = Object.freeze({
      ...options.identity,
      algorithms: Object.freeze([...options.identity.algorithms].sort()),
    });
  }

  /** Sign one validated redemption receipt using the exact configured algorithm set. */
  async sign(request: TicketRedemptionReceiptSigningRequest) {
    if (!(request.payload instanceof Uint8Array) || request.payload.byteLength === 0) {
      throw new MajikTicketValidationError("Receipt signing payload must be non-empty bytes.", "payload");
    }
    if (request.purpose !== "ticket-redemption-receipt") {
      throw new MajikTicketValidationError("Receipt signer only supports the dedicated receipt purpose.", "purpose");
    }
    if (this.#key.isLocked) throw new ProviderUnavailableError("MajikKey redemption receipt signer is locked");
    const configured = [...this.identity.algorithms].sort();
    const required = [...request.requiredAlgorithms].sort();
    if (
      configured.length === 0 ||
      configured.length !== required.length ||
      configured.some((algorithm, index) => algorithm !== required[index])
    ) {
      throw new MajikTicketValidationError(
        "Receipt signing request must use the exact configured receipt-signer algorithm set.",
        "requiredAlgorithms",
        MAJIK_TICKET_ERROR.ALGORITHM_POLICY_MISMATCH,
      );
    }
    const available = new Set(
      this.#key.listKeys()
        .filter((entry) => entry.purpose === "signature")
        .map((entry) => entry.id),
    );
    let algorithms: readonly KeyId[];
    try {
      algorithms = resolveSignatureAlgorithms([...request.requiredAlgorithms]).map((handler) => handler.keyId);
    } catch (cause) {
      throw new MajikTicketValidationError(
        "MajikKey cannot satisfy the receipt signer's exact algorithm set.",
        "requiredAlgorithms",
        MAJIK_TICKET_ERROR.ALGORITHM_POLICY_MISMATCH,
        cause,
      );
    }
    if (algorithms.some((algorithm) => !available.has(algorithm)) || algorithms.length !== required.length || [...algorithms].sort().some((algorithm, index) => algorithm !== required[index])) {
      throw new MajikTicketValidationError("Resolved receipt algorithms differ from the configured set.", "requiredAlgorithms");
    }
    const record = await MajikSignature.v2.sign(
      Uint8Array.from(request.payload),
      this.#key,
      {
        algorithms: [...algorithms],
        hashAlgorithm: HASH_ALGORITHM_ID.SHA3_512,
        contentType: ticketRedemptionReceiptContentType(),
        timestamp: request.timestamp,
      },
    );
    return Object.freeze({
      provider: "@majikah/majik-signature" as const,
      version: 2,
      value: Uint8Array.from(record.toCBOR()),
    });
  }
}
