import type { TicketSignerIdentity, TicketSignatureRequest, TicketSignatureResponse } from "../domain/types.js";
import type { SignerId } from "../identity/ids.js";

/** Resolve signer identity and request signatures without exporting private bytes. */
export interface SignerProvider {
  resolveSigner(signerId: SignerId): Promise<TicketSignerIdentity | undefined>;
  sign(request: TicketSignatureRequest): Promise<TicketSignatureResponse>;
}
