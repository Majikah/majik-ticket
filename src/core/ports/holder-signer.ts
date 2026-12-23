import type { AuthorityKeyFingerprint } from "../identity/digests.js";
import type { TicketSignerIdentity } from "../domain/types.js";

/** Resolve the recipient-held public signer descriptor for a bound-holder policy. */
export interface HolderSignerResolver {
  resolveHolderSigner(
    holderRef: string,
    expectedFingerprint: AuthorityKeyFingerprint,
  ): Promise<TicketSignerIdentity | undefined>;
}
