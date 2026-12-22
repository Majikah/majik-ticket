import type { MajikTicketDocument } from "../domain/ticket-document.js";
import { OperationNotImplementedError } from "../errors/errors.js";
import type { TicketProtocolDescriptor } from "./types.js";
import { TicketProtocolRegistry, readTicketProtocolHeader } from "./registry.js";

/** Dispatches only on the declared format, protocol, and container versions. */
export class TicketProtocolDispatcher {
  constructor(readonly registry: TicketProtocolRegistry) {}

  /** Detect and resolve a complete version tuple without parser fallback. */
  detect(input: unknown): TicketProtocolDescriptor {
    const descriptor = readTicketProtocolHeader(input);
    this.registry.resolve(descriptor);
    return descriptor;
  }

  /** Parse bytes through one exact registered handler. */
  async parse(input: Uint8Array | ArrayBuffer): Promise<MajikTicketDocument> {
    const descriptor = this.detect(input);
    return this.registry.resolve(descriptor).parse(input);
  }

  /** Parse a JSON-compatible document through its exact declared protocol/container tuple. */
  parseJSON(input: unknown): MajikTicketDocument {
    const descriptor = this.detect(input);
    const handler = this.registry.resolve(descriptor);
    if (!handler.parseJSON) {
      throw new OperationNotImplementedError(
        "JSON parsing for " + descriptor.format + " protocol " + descriptor.version,
      );
    }
    return handler.parseJSON(input);
  }

  /** Produce the secondary JSON inspection representation through the document handler. */
  serializeJSON(document: MajikTicketDocument, containerVersion?: number): unknown {
    const handler = this.registry.resolveForDocument(
      document.format,
      document.protocolVersion,
      containerVersion,
    );
    if (!handler.serializeJSON) {
      throw new OperationNotImplementedError(
        "JSON inspection for " + document.format + " protocol " + document.protocolVersion,
      );
    }
    return handler.serializeJSON(document);
  }

  /** Serialize through the document's sole registered container unless specified. */
  async serialize(
    document: MajikTicketDocument,
    containerVersion?: number,
  ): Promise<Uint8Array> {
    const handler = this.registry.resolveForDocument(
      document.format,
      document.protocolVersion,
      containerVersion,
    );
    return handler.serialize(document);
  }
}
