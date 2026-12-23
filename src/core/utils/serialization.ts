import { MajikTicket } from "../majik-ticket.js";
import type { MajikTicketOptions } from "../majik-ticket.js";
import type { MajikTicketDocument } from "../domain/ticket-document.js";

/** Serialize a document through its exact registered protocol/container handler. */
export function serializeTicket(
  document: MajikTicketDocument,
  options: MajikTicketOptions = {},
): Promise<Uint8Array> {
  return new MajikTicket(options).serialize(document);
}

/**
 * Produce the protocol-owned secondary JSON inspection representation.
 * This is not canonical MJKTIX CBOR serialization.
 */
export function serializeTicketJSON(
  document: MajikTicketDocument,
  options: MajikTicketOptions = {},
): unknown {
  return new MajikTicket(options).serializeJSON(document);
}
