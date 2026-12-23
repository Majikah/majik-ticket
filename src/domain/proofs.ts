import type { KeyId, MajikKeyFingerprint } from "@majikah/majik-key";
import type { AuthorityKeyId, SignerId } from "../identity/ids.js";
import type { TicketSignaturePurpose, TicketSignerRole } from "./policy.js";

/**
 * Opaque evidence envelope. MajikTicket records the artifact boundary; the
 * Majik Signature adapter owns the internal schema and version-specific mapping.
 */
export interface OpaqueSignatureArtifact {
  readonly provider: "@majikah/majik-signature";
  readonly version: number;
  readonly value: unknown;
}

/** Reference to one signer proof within the signature envelope. */
export interface TicketSignerProofReference {
  readonly signerId: SignerId;
  readonly keyId: AuthorityKeyId;
  /** MajikKey X25519 identity fingerprint matching the V2 record signerId. */
  readonly keyFingerprint: MajikKeyFingerprint;
  readonly role: TicketSignerRole;
  readonly purpose: Exclude<TicketSignaturePurpose, "finalization-attestation">;
  readonly algorithms: readonly KeyId[];
}

/** Authority identity binding for the finalization attestation. */
export interface TicketFinalizationAttestationReference {
  readonly signerId: SignerId;
  readonly keyId: AuthorityKeyId;
  /** Must match the authority-role signature record signerId. */
  readonly keyFingerprint: MajikKeyFingerprint;
  readonly algorithms: readonly KeyId[];
}

/** Proof bundle shape expected on a structurally finalized ticket. */
export interface TicketProofBundle {
  readonly signatureEnvelope: OpaqueSignatureArtifact;
  readonly envelopeSeal: OpaqueSignatureArtifact;
  readonly signerProofs: readonly TicketSignerProofReference[];
  readonly holderAcceptance?: OpaqueSignatureArtifact;
  readonly finalizationAttestation: OpaqueSignatureArtifact;
  readonly finalizationAttestationSigner: TicketFinalizationAttestationReference;
}

/** Progress snapshot returned while signer/holder proofs are still pending. */
export interface PendingTicket {
  readonly status: "pending";
  readonly draft: unknown;
  readonly collectedProofs: readonly TicketSignerProofReference[];
  readonly missingPurposes: readonly TicketSignaturePurpose[];
  /** Outstanding required signer IDs; threshold policies may list eligible alternatives. */
  readonly missingSignerIds?: readonly SignerId[];
}
