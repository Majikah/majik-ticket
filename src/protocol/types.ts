import type { MajikTicketDocument } from "../domain/ticket-document.js";

/** Format identifier used by the MajikTicket document family. */
export const MAJIK_TICKET_FORMAT = "MJKTIX" as const;

/** Fully declared outer format header selected before protocol-owned parsing. */
export interface TicketProtocolHeader {
  readonly format: typeof MAJIK_TICKET_FORMAT;
  readonly protocolVersion: number;
  readonly containerVersion: number;
}

/** Exact protocol/container identity selected by the root orchestrator. */
export interface TicketProtocolDescriptor {
  readonly format: string;
  readonly version: number;
  readonly containerVersion: number;
}

/** Isolated protocol/container handler. Parsing and serialization are protocol-owned. */
export interface TicketProtocolHandler {
  readonly format: string;
  readonly version: number;
  readonly containerVersion: number;
  parse(input: unknown): Promise<MajikTicketDocument> | MajikTicketDocument;
  serialize(document: MajikTicketDocument): Promise<Uint8Array> | Uint8Array;
}
