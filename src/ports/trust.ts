import type { TicketAuthorityIdentity, TicketSignerIdentity } from "../domain/types.js";
import type { AuthorityId, AuthorityKeyId, SignerId } from "../identity/ids.js";
import type { AuthorityKeyFingerprint, TicketDigest } from "../identity/digests.js";

/** Exact roster/key selection requested by a ticket's immutable signing policy. */
export interface TicketTrustReference {
  readonly version: string;
  readonly digest: TicketDigest;
}

/** Authority key and roster identity required to verify the authority proof on one ticket. */
export interface AuthorityTrustReference {
  readonly signerId: SignerId;
  readonly keyId: AuthorityKeyId;
  readonly publicKeyFingerprint: AuthorityKeyFingerprint;
  readonly roster: TicketTrustReference;
  /** Ticket signed issuance time; selects the historically effective manifest. */
  readonly authorizedAt?: string;
}

/** Authority trust lookup result from local, independently provisioned state. */
export type AuthorityTrustResolution =
  | { readonly status: "trusted"; readonly authority: TicketAuthorityIdentity }
  | { readonly status: "missing" | "stale" | "invalid"; readonly reason: string };

/** Delegated signer trust lookup result. */
export type SignerTrustResolution =
  | { readonly status: "trusted"; readonly signer: TicketSignerIdentity }
  | { readonly status: "missing"; readonly reason: string }
  | { readonly status: "unauthorized"; readonly reason: string }
  | { readonly status: "stale"; readonly reason: string }
  | { readonly status: "invalid"; readonly reason: string };

/**
 * Resolves authority and signer trust without trusting keys embedded in tickets.
 * Implementations should honor the optional ticket-pinned roster selection;
 * this permits old finalized tickets to remain verifiable after a key rotation.
 */
export interface SignerAuthorizationReference {
  readonly role: TicketSignerIdentity["role"];
  readonly principalId?: string;
  readonly requiredScope?: string;
  readonly authorizedAt?: string;
}
export interface TrustResolver {
  resolveAuthority(
    authorityId: AuthorityId,
    expected?: AuthorityTrustReference,
  ): Promise<AuthorityTrustResolution>;
  resolveSigner(
    authorityId: AuthorityId,
    signerId: SignerId,
    expectedRoster?: TicketTrustReference,
    authorization?: SignerAuthorizationReference,
  ): Promise<SignerTrustResolution>;
}
