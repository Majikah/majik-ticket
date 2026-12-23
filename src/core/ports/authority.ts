import type { TicketAuthorityIdentity, TicketSignatureRequest, TicketSignatureResponse } from "../domain/types.js";
import type { AuthorityId } from "../identity/ids.js";

/** Generic authority integration implemented by MajikEvent or another application. */
export interface TicketAuthorityProvider {
  resolveAuthority(authorityId: AuthorityId): Promise<TicketAuthorityIdentity | undefined>;
  signAuthority(request: TicketSignatureRequest): Promise<TicketSignatureResponse>;
}
