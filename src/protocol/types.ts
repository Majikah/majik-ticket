import type { MajikTicketDocument } from "../domain/ticket-document.js";

/** Format identifier used by the MajikTicket document family. */
export const MAJIK_TICKET_FORMAT = "MJKTIX" as const;

/**
 * Minimal structured header used for Phase 1 dispatch contracts.
 * Its field mapping is not yet the normative V1 binary/JSON wire schema.
 */
export interface TicketProtocolHeader {
  readonly format: typeof MAJIK_TICKET_FORMAT;
  readonly protocolVersion: number;
}

/** Exact protocol identity selected by the root orchestrator. */
export interface TicketProtocolDescriptor {
  readonly format: string;
  readonly version: number;
}

/** Isolated version handler. Parsing/serialization are protocol-owned. */
export interface TicketProtocolHandler {
  readonly format: string;
  readonly version: number;
  parse(input: unknown): Promise<MajikTicketDocument> | MajikTicketDocument;
  serialize(document: MajikTicketDocument): Promise<Uint8Array> | Uint8Array;
}
