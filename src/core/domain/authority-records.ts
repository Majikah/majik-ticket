import type { KeyId } from "@majikah/majik-key";
import type { AuthorityId, IssuerId, TicketId, SignerId } from "../identity/ids.js";
import type { TicketDigest } from "../identity/digests.js";
import type { TicketSignerIdentity, TicketJsonValue, TicketAuthorityIdentity } from "./types.js";
import type { TicketProfileDescriptor } from "./profiles.js";
import type { OpaqueSignatureArtifact } from "./proofs.js";
import type { AuthoritySignerRosterSnapshot } from "../ports/authority-manifest.js";

/** Domain and wire identifiers for signed authority-control records. */
export const AUTHORITY_MANIFEST_SCHEMA = "MJKTIX-AUTHORITY-MANIFEST" as const;
/** Current schema version for signed authority manifests. */
export const AUTHORITY_MANIFEST_VERSION = 1 as const;
/** Schema identifier for cumulative signed ticket-status updates. */
export const TICKET_STATUS_UPDATE_SCHEMA = "MJKTIX-TICKET-STATUS" as const;
/** Schema identifier for signed profile-context updates. */
export const AUTHORITY_CONTEXT_UPDATE_SCHEMA = "MJKTIX-AUTHORITY-CONTEXT" as const;

/** Trust/freshness and retention policy signed into each authority manifest. */
export interface AuthorityManifestPolicy {
  /** Maximum age of the latest authority manifest before trust becomes indeterminate. */
  readonly manifestMaxAgeMs: number;
  /** Maximum age of a signed status snapshot before offline verification becomes indeterminate. */
  readonly statusMaxAgeMs: number;
  /** Maximum age of a signed context snapshot before offline verification becomes indeterminate. */
  readonly contextMaxAgeMs: number;
  /** Maximum allowed clock skew when checking signed authority records. */
  readonly maxClockSkewMs: number;
  /** Minimum retention requested for authority audit records; storage policy remains host-enforced. */
  readonly auditRetentionDays: number;
  /** Minimum retention requested for redemption receipts; storage policy remains host-enforced. */
  readonly receiptRetentionDays: number;
}

/** An issuer's authority-granted scope and validity window. */
export interface AuthorityIssuerDelegation {
  readonly issuerId: IssuerId;
  readonly signerId: SignerId;
  readonly scopes: readonly string[];
  readonly notBefore: string;
  readonly expiresAt: string;
}

/** Dual-control proof of possession for a new authority signing key. */
export interface AuthorityKeyTransition {
  readonly nextSigner: TicketSignerIdentity;
  /** X25519 authority identity descriptor corresponding to nextSigner. */
  readonly nextAuthority: TicketAuthorityIdentity;
  readonly effectiveAt: string;
  /** Signed by the new key over the transition transcript. */
  readonly proofOfPossession: OpaqueSignatureArtifact;
}

/** Canonical authority manifest payload; all roster and delegation changes are append-only revisions. */
export interface AuthorityManifestPayload {
  readonly schema: typeof AUTHORITY_MANIFEST_SCHEMA;
  readonly version: typeof AUTHORITY_MANIFEST_VERSION;
  readonly authorityId: AuthorityId;
  readonly revision: number;
  readonly previousDigest?: TicketDigest;
  readonly issuedAt: string;
  readonly validUntil: string;
  /** Active authority key that signs this manifest. */
  readonly signer: TicketSignerIdentity;
  /** Independently verifiable MajikKey identity descriptor for the active key. */
  readonly authority: TicketAuthorityIdentity;
  readonly roster: AuthoritySignerRosterSnapshot;
  readonly issuerDelegations: readonly AuthorityIssuerDelegation[];
  /** Exact HTTPS origins authenticated by this manifest for later metadata refresh. */
  readonly metadataOrigins: readonly string[];
  readonly policy: AuthorityManifestPolicy;
  /** Optional rotation takes effect for subsequent records at effectiveAt. */
  readonly keyTransition?: AuthorityKeyTransition;
}

/** Authority-signed immutable manifest. */
export interface SignedAuthorityManifest {
  readonly payload: AuthorityManifestPayload;
  readonly signature: OpaqueSignatureArtifact;
}

/** Root signer pinned independently by the operator, never learned from the bundle itself. */
export interface AuthorityTrustAnchor {
  readonly schema: "MJKTIX-AUTHORITY-TRUST-ANCHOR";
  readonly version: 1;
  readonly authorityId: AuthorityId;
  readonly rootSigner: TicketSignerIdentity;
  /** Out-of-band X25519 authority identity matching the root signer. */
  readonly rootAuthority: TicketAuthorityIdentity;
  readonly provisionedAt: string;
  readonly minimumManifestRevision: number;
  /** Optional independently pinned initial manifest digest. */
  readonly initialManifestDigest?: TicketDigest;
}

/** Externally retained monotonic checkpoint for manifest rollback/fork detection. */
export interface AuthorityManifestCheckpoint {
  readonly schema: "MJKTIX-AUTHORITY-CHECKPOINT";
  readonly version: 1;
  readonly authorityId: AuthorityId;
  readonly revision: number;
  readonly digest: TicketDigest;
}

/** Portable trust bundle; the trust anchor/checkpoint must be provisioned out of band. */
export interface AuthorityTrustBundle {
  readonly schema: "MJKTIX-AUTHORITY-TRUST-BUNDLE";
  readonly version: 1;
  readonly authorityId: AuthorityId;
  readonly manifests: readonly SignedAuthorityManifest[];
  readonly statusUpdates: readonly SignedTicketStatusUpdate[];
  readonly contextUpdates: readonly SignedAuthorityContextUpdate[];
}

/** One permanently revoked ticket entry in a cumulative status snapshot. */
export interface TicketRevocationEntry {
  readonly ticketId: TicketId;
  readonly revokedAt: string;
  readonly reason?: string;
}

/** Signed, cumulative, append-only ticket revocation snapshot. */
export interface TicketStatusUpdatePayload {
  readonly schema: typeof TICKET_STATUS_UPDATE_SCHEMA;
  readonly version: 1;
  readonly authorityId: AuthorityId;
  readonly revision: number;
  readonly previousDigest?: TicketDigest;
  readonly issuedAt: string;
  readonly validUntil: string;
  readonly signer: TicketSignerIdentity;
  /** Revocation is terminal: later snapshots must retain every prior entry. */
  readonly revokedTickets: readonly TicketRevocationEntry[];
}

/** Signed ticket-status snapshot. */
export interface SignedTicketStatusUpdate {
  readonly payload: TicketStatusUpdatePayload;
  readonly signature: OpaqueSignatureArtifact;
}

/** Signed profile-context update. Cancellation is explicit context state, not ticket revocation. */
export interface AuthorityContextUpdatePayload {
  readonly schema: typeof AUTHORITY_CONTEXT_UPDATE_SCHEMA;
  readonly version: 1;
  readonly authorityId: AuthorityId;
  readonly profile: TicketProfileDescriptor;
  readonly revision: number;
  readonly previousDigest?: TicketDigest;
  readonly issuedAt: string;
  readonly effectiveAt: string;
  readonly validUntil: string;
  readonly signer: TicketSignerIdentity;
  readonly state: "active" | "cancelled";
  readonly payload: TicketJsonValue;
}

/** Signed authority-context snapshot. */
export interface SignedAuthorityContextUpdate {
  readonly payload: AuthorityContextUpdatePayload;
  readonly signature: OpaqueSignatureArtifact;
}

/** Cryptographic purpose identifiers are distinct from ticket and receipt signatures. */
export const TICKET_ISSUANCE_SCOPE = "ticket.issue" as const;

/** Distinct signing purposes used for authority-control records. */
export type AuthorityRecordPurpose =
  | "authority-manifest-v1"
  | "authority-key-transition-v1"
  | "ticket-status-update-v1"
  | "authority-context-update-v1";

/** Shared request used by signing and verification adapters. */
/** Majik Signature V2 purpose-separated content type for authority-control records. */
export function authorityRecordContentType(purpose: AuthorityRecordPurpose): string {
  return "application/vnd.majikah.mjktix; purpose=" + purpose;
}

/** Input passed to an authority-record signing or verification provider. */
export interface AuthorityRecordSignatureRequest {
  readonly purpose: AuthorityRecordPurpose;
  readonly payload: Uint8Array;
  readonly timestamp: string;
  readonly validUntil?: string;
  readonly signer: TicketSignerIdentity;
  readonly requiredAlgorithms: readonly KeyId[];
}

/** A delegated issuer is allowed only while its authority-signed delegation is current. */
export interface AuthorityIssuerAuthorization {
  readonly status: "authorized" | "unauthorized" | "stale";
  readonly reason?: string;
  readonly issuerId: IssuerId;
  readonly scopes: readonly string[];
}
