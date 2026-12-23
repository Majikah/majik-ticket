import type { KeyId } from "@majikah/majik-key";
import type {
  AuthorityId,
  AuthorityKeyId,
  EventId,
  IssuerId,
  SignerId,
  TicketId,
} from "../identity/ids.js";
import type { AuthorityKeyFingerprint, TicketDigest } from "../identity/digests.js";
import type {
  EventTicketEntitlementProfileData,
  TicketProfileDataFor,
  TicketProfileDescriptor,
  TicketProfileId,
} from "./profiles.js";
import type { TicketHolderPolicy, TicketSigningPolicy } from "./policy.js";
import type { TicketUsagePolicy } from "./validity.js";
import type { TicketValidityRequest, TicketValidity } from "./validity.js";
import type { TicketProofBundle } from "./proofs.js";

import type { TicketJsonValue, TicketMetadata } from "./metadata.js";
/** Public metadata value types shared by ticket documents and event profiles. */
export type {
  EventImage,
  EventMetadata,
  EventMetadataExtension,
  EventVenue,
  EventVenueAddress,
  SupportedEventImageMediaType,
  TicketJsonValue,
  TicketMetadata,
  TicketMetadataValue,
  TicketMetadataJSON,
} from "./metadata.js";

/** Namespaced profile-independent extension. */
export interface TicketExtension {
  /** Extension schema version within its namespace/name pair; omitted means V1. */
  readonly version?: number;
  readonly namespace: string;
  readonly name: string;
  readonly critical: boolean;
  readonly value: TicketJsonValue;
}
/** Input to the draft factory; the ticket ID and creation time are generated. */
export interface TicketDraftInput<
  P extends TicketProfileId = TicketProfileId,
  TMetadata extends TicketMetadata = TicketMetadata,
> {
  readonly authorityId: AuthorityId;
  readonly issuerId: IssuerId;
  readonly profile: TicketProfileDescriptor<P>;
  readonly profileData: TicketProfileDataFor<P>;
  readonly validity: TicketValidityRequest;
  readonly usage: TicketUsagePolicy;
  readonly signingPolicy: TicketSigningPolicy;
  readonly holderPolicy?: TicketHolderPolicy;
  readonly extensions?: readonly TicketExtension[];
  readonly metadata?: TMetadata;
  readonly transferPolicy?: TicketTransferPolicy;
  readonly authorityContext?: AuthorityContextReference;
  readonly supersedes?: TicketSupersessionReference;
}

/** Draft input for a known profile; the orchestrator supplies the descriptor. */
export type TicketProfileDraftInput<
  P extends TicketProfileId,
  TMetadata extends TicketMetadata = TicketMetadata,
> = Omit<TicketDraftInput<P, TMetadata>, "profile">;

/**
 * Input for an event attendance-format shortcut. The method supplies the
 * signed attendanceMode while callers provide the remaining event entitlements.
 */
export type EventAttendanceDraftInput<
  TMetadata extends TicketMetadata = TicketMetadata,
> = Omit<TicketProfileDraftInput<"event-entry", TMetadata>, "profileData"> & {
  readonly profileData: Omit<EventTicketEntitlementProfileData, "attendanceMode">;
};

/** Complete, validated draft snapshot generated before signing starts. */
export interface TicketDraftSnapshot<
  P extends TicketProfileId = TicketProfileId,
  TMetadata extends TicketMetadata = TicketMetadata,
> extends Omit<
    TicketDraftInput<P, TMetadata>,
    "holderPolicy" | "extensions" | "metadata" | "transferPolicy"
  > {
  readonly ticketId: TicketId;
  readonly createdAt: string;
  readonly holderPolicy: TicketHolderPolicy;
  readonly extensions: readonly TicketExtension[];
  readonly metadata?: TMetadata;
  readonly transferPolicy: TicketTransferPolicy;
}

/** Common logical document model; exact JSON/CBOR field mapping remains Phase 2. */
export interface TicketDocumentData<
  P extends TicketProfileId = TicketProfileId,
  TMetadata extends TicketMetadata = TicketMetadata,
> {
  readonly format: "MJKTIX";
  readonly protocolVersion: number;
  readonly ticketId: TicketId;
  readonly authorityId: AuthorityId;
  readonly issuerId: IssuerId;
  readonly profile: TicketProfileDescriptor<P>;
  readonly profileData: TicketProfileDataFor<P>;
  readonly validity: TicketValidity;
  readonly usage: TicketUsagePolicy;
  readonly signingPolicy: TicketSigningPolicy;
  readonly holderPolicy: TicketHolderPolicy;
  readonly extensions: readonly TicketExtension[];
  readonly metadata?: TMetadata;
  readonly transferPolicy: TicketTransferPolicy;
  readonly authorityContext?: AuthorityContextReference;
  readonly supersedes?: TicketSupersessionReference;
  readonly proofs?: TicketProofBundle;
}

/** A structurally finalized document must have the complete proof bundle. */
export interface FinalizedTicketData<
  P extends TicketProfileId = TicketProfileId,
  TMetadata extends TicketMetadata = TicketMetadata,
> extends TicketDocumentData<P, TMetadata> {
  readonly proofs: TicketProofBundle;
}

/** Whether and under what constraints a ticket entitlement can be transferred. */
export type TicketTransferPolicy =
  | { readonly mode: "non-transferable" }
  | {
      readonly mode: "transferable";
      readonly requiresHolderAcceptance: boolean;
      readonly maxTransfers?: number;
    };

/** Authenticated link from a replacement ticket to the exact previous document. */
export interface TicketSupersessionReference {
  readonly ticketId: TicketId;
  readonly documentDigest: TicketDigest;
  readonly reason?: string;
}

/** Authority identity and its independently provisioned public-key descriptor. */
export interface TicketAuthorityIdentity {
  readonly authorityId: AuthorityId;
  readonly keyId: AuthorityKeyId;
  readonly publicKeyFingerprint: AuthorityKeyFingerprint;
  readonly publicKey: Uint8Array;
  readonly algorithmCapabilities: readonly KeyId[];
}

/** Public verification-key descriptor; never contains private key material. */
export interface TicketSignerVerificationKey {
  readonly id: KeyId;
  /** Canonical Base64 public-key bytes suitable for Majik Signature verification. */
  readonly publicKey: string;
}

/** Public signer identity descriptor, separate from trusted key configuration. */
export interface TicketSignerIdentity {
  readonly signerId: SignerId;
  readonly role: "authority" | "issuer" | "staff" | "holder";
  readonly keyId: AuthorityKeyId;
  readonly publicKeyFingerprint: AuthorityKeyFingerprint;
  readonly algorithmCapabilities: readonly KeyId[];
  readonly verificationKeys: readonly TicketSignerVerificationKey[];
  readonly principalId?: AuthorityId | IssuerId;
  readonly notBefore?: string;
  readonly expiresAt?: string;
  readonly scopes?: readonly string[];
}

/** Profile context reference resolved independently from the ticket payload. */
export interface AuthorityContextReference {
  readonly authorityId: AuthorityId;
  readonly profile: TicketProfileDescriptor;
  readonly revision: number;
  readonly digest?: TicketDigest;
}

/** Domain-level request used by the Majik Signature adapter. */
export interface TicketSignatureRequest {
  readonly signerId: SignerId;
  readonly keyId: AuthorityKeyId;
  readonly purpose: "ticket-authority" | "ticket-issuer" | "staff-cosign" | "holder-acceptance" | "finalization-attestation";
  readonly payload: Uint8Array;
  readonly requiredAlgorithms: readonly KeyId[];
  readonly validUntil?: string;
  /** Majik Signature V2 issuer-policy commitment, when the envelope requires one. */
  readonly policyHash?: TicketDigest;
  /** Canonical signing time selected through the injected clock. */
  readonly timestamp?: string;
}

/** Opaque signature response returned by a signer provider. */
export interface TicketSignatureResponse {
  readonly signerId: SignerId;
  readonly keyId: AuthorityKeyId;
  readonly purpose: TicketSignatureRequest["purpose"];
  readonly algorithms: readonly KeyId[];
  readonly signedAt: string;
  readonly validUntil?: string;
  readonly evidence: unknown;
}
