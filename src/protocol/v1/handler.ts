import { ProtocolDetectionError } from "../../errors/errors.js";
import type { MajikTicketDocument } from "../../domain/ticket-document.js";
import { createDefaultTicketProfileRegistry } from "../../profiles/registry.js";
import type { TicketProfileRegistry } from "../../profiles/registry.js";
import { serializeMajikTicketV1, parseMajikTicketV1 } from "./wire.js";
import { parseMajikTicketV1JSON, serializeMajikTicketV1JSON } from "./json.js";
import type { TicketProtocolHandler } from "../types.js";
import { MAJIK_TICKET_FORMAT } from "../types.js";

/** Exact MJKTIX protocol V1 / container V1 implementation. */
export class MajikTicketV1Protocol implements TicketProtocolHandler {
  readonly format = MAJIK_TICKET_FORMAT;
  readonly version = 1;
  readonly containerVersion = 1;
  readonly #profiles: TicketProfileRegistry;

  constructor(profiles: TicketProfileRegistry = createDefaultTicketProfileRegistry()) {
    this.#profiles = profiles;
  }

  parse(input: unknown): MajikTicketDocument {
    if (!(input instanceof Uint8Array) && !(input instanceof ArrayBuffer)) {
      throw new ProtocolDetectionError("MJKTIX V1 parsing requires binary CBOR bytes.");
    }
    return parseMajikTicketV1(input, this.#profiles);
  }

  serialize(document: MajikTicketDocument): Uint8Array {
    return serializeMajikTicketV1(document.toData(), this.#profiles);
  }

  parseJSON(input: unknown): MajikTicketDocument {
    return parseMajikTicketV1JSON(input, this.#profiles);
  }

  serializeJSON(document: MajikTicketDocument): unknown {
    return serializeMajikTicketV1JSON(document.toData(), this.#profiles);
  }
}
