import type { TicketAuthorityIdentity, TicketSignerIdentity } from "../domain/types.js";
import type { AuthorityId, SignerId } from "../identity/ids.js";

/** Authority trust lookup result from local, independently provisioned state. */
export type AuthorityTrustResolution =
  | { readonly status: "trusted"; readonly authority: TicketAuthorityIdentity }
  | { readonly status: "missing" | "stale" | "invalid"; readonly reason: string };

/** Delegated signer trust lookup result. */
export type SignerTrustResolution =
  | { readonly status: "trusted"; readonly signer: TicketSignerIdentity }
  | { readonly status: "missing" | "unauthorized" | "stale" | "invalid"; readonly reason: string };

/** Resolves authority and signer trust without trusting keys embedded in tickets. */
export interface TrustResolver {
  resolveAuthority(authorityId: AuthorityId): Promise<AuthorityTrustResolution>;
  resolveSigner(
    authorityId: AuthorityId,
    signerId: SignerId,
  ): Promise<SignerTrustResolution>;
}
