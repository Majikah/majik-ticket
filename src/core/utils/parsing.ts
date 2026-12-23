import { MajikTicket } from "../majik-ticket.js";
import type { MajikTicketOptions } from "../majik-ticket.js";
import { parseStrictJsonText } from "../validation/strict-json.js";
import type { StrictJsonTextOptions } from "../validation/strict-json.js";
import type { MajikTicketDocument } from "../domain/ticket-document.js";
import type { TicketProtocolDescriptor } from "../protocol/types.js";

/** Detect and validate the exact registered format/protocol/container tuple. */
export function detectTicketProtocol(
  input: unknown,
  options: MajikTicketOptions = {},
): TicketProtocolDescriptor {
  return new MajikTicket(options).detectProtocol(input);
}

/** Parse binary MJKTIX input through its one exact registered protocol handler. */
export function parseTicket(
  input: Uint8Array | ArrayBuffer,
  options: MajikTicketOptions = {},
): Promise<MajikTicketDocument> {
  return new MajikTicket(options).parse(input);
}

/** Parse a JSON-compatible ticket object through its declared protocol handler. */
export function parseTicketJSON(
  input: unknown,
  options: MajikTicketOptions = {},
): MajikTicketDocument {
  return new MajikTicket(options).parseJSON(input);
}

/**
 * Parse strict JSON text before protocol dispatch. Parser limits are separate
 * from protocol registration options and never enable handler fallback.
 */
export function parseTicketJSONText(
  text: string,
  ticketOptions: MajikTicketOptions = {},
  parserOptions: StrictJsonTextOptions = {},
): MajikTicketDocument {
  const input = parseStrictJsonText(text, parserOptions);
  return new MajikTicket(ticketOptions).parseJSON(input);
}
