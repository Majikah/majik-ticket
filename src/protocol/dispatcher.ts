import type { MajikTicketDocument } from "../domain/ticket-document.js";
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
