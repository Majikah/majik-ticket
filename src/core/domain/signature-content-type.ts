import type { TicketSignaturePurpose } from "./policy.js";

/** Shared signed content-type namespace for purpose-bound MJKTIX V1 records. */
export const MAJIK_TICKET_SIGNATURE_CONTENT_TYPE = "application/vnd.majikah.mjktix";

/**
 * Return the signed application-level purpose marker for a ticket signature.
 *
 * This string is not an IANA registration or a trust assertion. Consumers must
 * still validate the signer role and purpose against authenticated policy.
 */
export function majikTicketSignatureContentType(purpose: TicketSignaturePurpose): string {
  return MAJIK_TICKET_SIGNATURE_CONTENT_TYPE + "; purpose=" + purpose;
}
