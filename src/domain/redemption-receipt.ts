import type { KeyId, MajikKeyFingerprint } from "@majikah/majik-key";
import type {
  AuthorityId,
  AuthorityKeyId,
  RedemptionId,
  SignerId,
  TicketId,
  VerifierId,
} from "../identity/ids.js";
import type { TicketDigest } from "../identity/digests.js";
import type { TicketUsagePolicy } from "./validity.js";
import type { OpaqueSignatureArtifact } from "./proofs.js";

/** Domain-separation identifier for the standalone redemption-receipt payload. */
export const TICKET_REDEMPTION_RECEIPT_SCHEMA = "MJKTIX-REDEMPTION-RECEIPT" as const;
export const TICKET_REDEMPTION_RECEIPT_VERSION = 1 as const;
/** Receipt signatures are not ticket-issuance signatures and use their own purpose. */
export const TICKET_REDEMPTION_RECEIPT_PURPOSE = "ticket-redemption-receipt" as const;

/** Public identity reference for the local verifier/operator signing a receipt. */
export interface TicketRedemptionReceiptSignerIdentity {
  readonly signerId: SignerId;
  readonly keyId: AuthorityKeyId;
  readonly keyFingerprint: MajikKeyFingerprint;
  readonly algorithms: readonly KeyId[];
}

/**
 * Canonical, signed receipt claims. The ticket digest binds the complete signed
 * ticket payload; unsigned display metadata is intentionally not copied here.
 */
export interface TicketRedemptionReceiptPayload {
  readonly schema: typeof TICKET_REDEMPTION_RECEIPT_SCHEMA;
  readonly version: typeof TICKET_REDEMPTION_RECEIPT_VERSION;
  readonly authorityId: AuthorityId;
  readonly ticketId: TicketId;
  readonly ticketDigest: TicketDigest;
  readonly redemptionId: RedemptionId;
  readonly verifierId: VerifierId;
  /** One-based ordinal allocated atomically by the redemption store. */
  readonly ordinal: number;
  readonly redeemedAt: string;
  readonly usage: TicketUsagePolicy;
  readonly signer: TicketRedemptionReceiptSignerIdentity;
}

/** Standalone signed evidence; it never mutates the original ticket document. */
export interface TicketRedemptionReceipt {
  readonly payload: TicketRedemptionReceiptPayload;
  readonly signature: OpaqueSignatureArtifact;
}
