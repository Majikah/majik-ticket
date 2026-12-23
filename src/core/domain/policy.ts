import type { KeyId, MajikKeyFingerprint } from "@majikah/majik-key";
import type { TicketDigest } from "../identity/digests.js";
import type {
  AuthorityKeyId,
  SignerId,
} from "../identity/ids.js";

/** Signer roles represented in the ticket's authenticated policy. */
export type TicketSignerRole = "authority" | "issuer" | "staff" | "holder";

/** Purpose bound to a ticket-related signature operation. */
export type TicketSignaturePurpose =
  | "ticket-authority"
  | "ticket-issuer"
  | "staff-cosign"
  | "holder-acceptance"
  | "finalization-attestation";

/** Additional staff signer requirement; authority and issuer remain mandatory separately. */
export type StaffSignerPolicy =
  | { readonly mode: "none" }
  | {
      readonly mode: "explicit";
      readonly requiredSignerIds: readonly SignerId[];
    }
  | {
      readonly mode: "all-of";
      readonly groupId: string;
      readonly rosterVersion: string;
    }
  | {
      readonly mode: "threshold";
      readonly groupId: string;
      readonly rosterVersion: string;
      readonly requiredCount: number;
    };

/** Exact, authority-selected signature algorithm set. No fallback is implied. */
export interface TicketAlgorithmPolicy {
  readonly requiredAlgorithms: readonly KeyId[];
}

/** Signer identity and key metadata included in an authority-authenticated roster. */
export interface TicketSignerDescriptor {
  readonly signerId: SignerId;
  readonly role: TicketSignerRole;
  readonly keyId: AuthorityKeyId;
  readonly publicKeyFingerprint: MajikKeyFingerprint;
  readonly algorithmCapabilities: readonly KeyId[];
  readonly scopes?: readonly string[];
  readonly notBefore?: string;
  readonly expiresAt?: string;
}

/** Versioned signer-roster commitment associated with a signing policy. */
export interface TicketSignerRosterReference {
  readonly version: string;
  readonly digest: TicketDigest;
}

/**
 * Immutable signer-policy snapshot. Authority and issuer are separate required
 * principals and separate key entries; staff policy can never replace either.
 */
export interface TicketSigningPolicy extends TicketAlgorithmPolicy {
  readonly authoritySignerId: SignerId;
  readonly issuerSignerId: SignerId;
  readonly authorityKeyId: AuthorityKeyId;
  readonly issuerKeyId: AuthorityKeyId;
  readonly roster: TicketSignerRosterReference;
  readonly staff: StaffSignerPolicy;
}

/** Ticket holder behavior is explicitly bearer or cryptographically bound. */
export type TicketHolderPolicy =
  | {
      readonly mode: "bearer";
      readonly acceptance: "none";
    }
  | {
      readonly mode: "bound";
      readonly holderRef: string;
      readonly publicKeyFingerprint: MajikKeyFingerprint;
      readonly acceptance: "optional" | "required";
    };
