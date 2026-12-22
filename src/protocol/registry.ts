import {
  MajikTicketError,
  MAJIK_TICKET_ERROR,
  ProtocolDetectionError,
  UnsupportedProtocolVersionError,
} from "../errors/errors.js";
import type { TicketProtocolDescriptor, TicketProtocolHandler } from "./types.js";
import { MAJIK_TICKET_FORMAT } from "./types.js";
import { isPlainRecord } from "../validation/common.js";

/** Isolated protocol-handler registry keyed by exact format and version. */
export class TicketProtocolRegistry {
  readonly #handlers = new Map<string, TicketProtocolHandler>();

  constructor(handlers: readonly TicketProtocolHandler[] = []) {
    for (const handler of handlers) this.register(handler);
  }

  /** Register a unique handler; a version cannot silently replace another. */
  register(handler: TicketProtocolHandler): this {
    if (
      !handler ||
      typeof handler.format !== "string" ||
      handler.format.length === 0 ||
      handler.format.trim() !== handler.format ||
      !Number.isSafeInteger(handler.version) ||
      handler.version <= 0 ||
      typeof handler.parse !== "function" ||
      typeof handler.serialize !== "function"
    ) {
      throw new MajikTicketError(
        MAJIK_TICKET_ERROR.INVALID_TICKET,
        "Protocol handler metadata is invalid.",
      );
    }
    const key = this.#key(handler.format, handler.version);
    if (this.#handlers.has(key)) {
      throw new MajikTicketError(
        MAJIK_TICKET_ERROR.AMBIGUOUS_PROTOCOL,
        `A handler is already registered for ${handler.format} version ${handler.version}.`,
        { details: { format: handler.format, version: handler.version } },
      );
    }
    this.#handlers.set(key, Object.freeze({
      format: handler.format,
      version: handler.version,
      parse: handler.parse,
      serialize: handler.serialize,
    }));
    return this;
  }

  /** Resolve the one exact version handler or fail closed. */
  resolve(descriptor: TicketProtocolDescriptor): TicketProtocolHandler {
    if (
      !descriptor ||
      typeof descriptor.format !== "string" ||
      !Number.isSafeInteger(descriptor.version) ||
      descriptor.version <= 0
    ) {
      throw new ProtocolDetectionError(
        "Protocol descriptor must contain a format and positive safe-integer version.",
      );
    }
    const handler = this.#handlers.get(this.#key(descriptor.format, descriptor.version));
    if (!handler) {
      throw new UnsupportedProtocolVersionError(descriptor.format, descriptor.version);
    }
    return handler;
  }

  /** List registered handlers without exposing mutable registry internals. */
  list(): readonly TicketProtocolDescriptor[] {
    return Object.freeze(
      [...this.#handlers.values()]
        .map(({ format, version }) => Object.freeze({ format, version }))
        .sort((a, b) =>
          a.format === b.format ? a.version - b.version : a.format.localeCompare(b.format),
        ),
    );
  }

  #key(format: string, version: number): string {
    return `${format}\u0000${version}`;
  }
}

/**
 * Read only own data properties from an already-decoded structured value.
 * Accessors, arrays, class instances, and proxy failures are rejected. Raw
 * binary format detection belongs to the Phase 2 codec boundary.
 */
export function readTicketProtocolHeader(input: unknown): TicketProtocolDescriptor {
  if (!isPlainRecord(input)) {
    throw new ProtocolDetectionError(
      "Protocol detection requires a plain, already-decoded ticket object in Phase 1.",
    );
  }

  let format: unknown;
  let version: unknown;
  try {
    const formatDescriptor = Object.getOwnPropertyDescriptor(input, "format");
    const versionDescriptor = Object.getOwnPropertyDescriptor(input, "protocolVersion");
    format = formatDescriptor && "value" in formatDescriptor ? formatDescriptor.value : undefined;
    version = versionDescriptor && "value" in versionDescriptor ? versionDescriptor.value : undefined;
  } catch {
    throw new ProtocolDetectionError("Protocol header could not be inspected safely.");
  }

  if (format !== MAJIK_TICKET_FORMAT) {
    throw new ProtocolDetectionError(
      `Input must declare the ${MAJIK_TICKET_FORMAT} format.`,
    );
  }
  if (!Number.isSafeInteger(version) || (version as number) <= 0) {
    throw new ProtocolDetectionError(
      "MJKTIX protocolVersion must be a positive safe integer.",
    );
  }
  return Object.freeze({ format: MAJIK_TICKET_FORMAT, version: version as number });
}
