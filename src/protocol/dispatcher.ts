import { ProtocolDetectionError } from "../errors/errors.js";
import type { MajikTicketDocument } from "../domain/ticket-document.js";
import type { TicketProtocolDescriptor } from "./types.js";
import { TicketProtocolRegistry, readTicketProtocolHeader } from "./registry.js";

/**
 * Detects the declared protocol once and delegates to exactly one handler.
 * It never retries another version after a parse failure.
 */
export class TicketProtocolDispatcher {
  constructor(readonly registry: TicketProtocolRegistry) {}

  /** Detect a declared MJKTIX version from a structured, already-decoded header. */
  detect(input: unknown): TicketProtocolDescriptor {
    try {
      const descriptor = readTicketProtocolHeader(input);
      this.registry.resolve(descriptor);
      return descriptor;
    } catch (error) {
      if (error instanceof Error && error.message.startsWith("Input does not declare")) {
        throw new ProtocolDetectionError(error.message);
      }
      throw error;
    }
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
