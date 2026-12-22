import { OperationNotImplementedError } from "../../errors/errors.js";
import type { MajikTicketDocument } from "../../domain/ticket-document.js";
import type { TicketProtocolHandler } from "../types.js";
import { MAJIK_TICKET_FORMAT } from "../types.js";

/**
 * MJKTIX V1 contract handler. Phase 1 registers version ownership and dispatch
 * only; the V1 schema mapper and deterministic-CBOR codec are Phase 2 work.
 */
export class MajikTicketV1Protocol implements TicketProtocolHandler {
  readonly format = MAJIK_TICKET_FORMAT;
  readonly version = 1;

  parse(_input: unknown): never {
    throw new OperationNotImplementedError("MJKTIX V1 parsing");
  }

  serialize(_document: MajikTicketDocument): never {
    throw new OperationNotImplementedError("MJKTIX V1 serialization");
  }
}
