import type { KeyId } from "@majikah/majik-key";
import type { OpaqueSignatureArtifact } from "../domain/proofs.js";
import type { TicketRedemptionReceiptSignerIdentity } from "../domain/redemption-receipt.js";
import { TICKET_REDEMPTION_RECEIPT_PURPOSE } from "../domain/redemption-receipt.js";

/** Purpose-bound input to the configured local receipt signer. */
export interface TicketRedemptionReceiptSigningRequest {
  readonly purpose: typeof TICKET_REDEMPTION_RECEIPT_PURPOSE;
  /** Canonical domain-separated receipt payload bytes, excluding the signature. */
  readonly payload: Uint8Array;
  readonly timestamp: string;
  readonly requiredAlgorithms: readonly KeyId[];
}

/**
 * Local signing boundary for redemption receipts. The host supplies the
 * signer identity and keeps private-key handling inside its own key provider.
 */
export interface TicketRedemptionReceiptSigner {
  readonly identity: TicketRedemptionReceiptSignerIdentity;
  sign(request: TicketRedemptionReceiptSigningRequest): Promise<OpaqueSignatureArtifact>;
}
