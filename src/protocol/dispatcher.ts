import type { MajikTicketDocument } from "../domain/ticket-document.js";
import type { TicketProtocolDescriptor } from "./types.js";
import { TicketProtocolRegistry, readTicketProtocolHeader } from "./registry.js";

/**
 * Detects the declared format/version once and delegates to exactly one
 * registered handler. A failed parse never triggers a downgrade retry.
 */
export class TicketProtocolDispatcher {
  constructor(readonly registry: TicketProtocolRegistry) {}

  /** Detect a declared MJKTIX version from a structured, already-decoded header. */
  detect(input: unknown): TicketProtocolDescriptor {
    const descriptor = readTicketProtocolHeader(input);
    this.registry.resolve(descriptor);
    return descriptor;
  }

  /** Parse through the exact selected version handler; no downgrade fallback exists. */
  async parse(input: unknown): Promise<MajikTicketDocument> {
    const descriptor = this.detect(input);
    const handler = this.registry.resolve(descriptor);
    return handler.parse(input);
  }

  /** Serialize through the exact handler matching the document's protocol version. */
  async serialize(document: MajikTicketDocument): Promise<Uint8Array> {
    const handler = this.registry.resolve({
      format: document.format,
      version: document.protocolVersion,
    });
    return handler.serialize(document);
  }
}
