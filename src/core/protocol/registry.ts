import {
  MajikTicketError,
  MAJIK_TICKET_ERROR,
  ProtocolDetectionError,
  UnsupportedContainerVersionError,
  UnsupportedProtocolVersionError,
} from "../errors/errors.js";
import type { TicketProtocolDescriptor, TicketProtocolHandler } from "./types.js";
import { MAJIK_TICKET_FORMAT } from "./types.js";
import { isPlainRecord } from "../validation/common.js";
import { decodeDeterministicCbor } from "../cbor/deterministic-cbor.js";

/** Isolated handler registry keyed by the complete format/protocol/container tuple. */
export class TicketProtocolRegistry {
  readonly #handlers = new Map<string, TicketProtocolHandler>();

  constructor(handlers: readonly TicketProtocolHandler[] = []) {
    for (const handler of handlers) this.register(handler);
  }

  /** Register one exact container handler without permitting replacement. */
  register(handler: TicketProtocolHandler): this {
    if (
      !handler ||
      typeof handler.format !== "string" ||
      handler.format.length === 0 ||
      handler.format.trim() !== handler.format ||
      !Number.isSafeInteger(handler.version) ||
      handler.version <= 0 ||
      !Number.isSafeInteger(handler.containerVersion) ||
      handler.containerVersion <= 0 ||
      typeof handler.parse !== "function" ||
      typeof handler.serialize !== "function" ||
      (handler.parseJSON !== undefined && typeof handler.parseJSON !== "function") ||
      (handler.serializeJSON !== undefined && typeof handler.serializeJSON !== "function")
    ) {
      throw new MajikTicketError(
        MAJIK_TICKET_ERROR.INVALID_TICKET,
        "Protocol handler metadata must include a format, positive protocol version, positive container version, parser, and serializer.",
      );
    }
    const key = this.#key(handler.format, handler.version, handler.containerVersion);
    if (this.#handlers.has(key)) {
      throw new MajikTicketError(
        MAJIK_TICKET_ERROR.AMBIGUOUS_PROTOCOL,
        `A handler is already registered for ${handler.format} protocol ${handler.version} container ${handler.containerVersion}.`,
        { details: { format: handler.format, version: handler.version, containerVersion: handler.containerVersion } },
      );
    }
    this.#handlers.set(key, Object.freeze({
      format: handler.format,
      version: handler.version,
      containerVersion: handler.containerVersion,
      parse: handler.parse.bind(handler),
      serialize: handler.serialize.bind(handler),
      ...(handler.parseJSON ? { parseJSON: handler.parseJSON.bind(handler) } : {}),
      ...(handler.serializeJSON ? { serializeJSON: handler.serializeJSON.bind(handler) } : {}),
    }));
    return this;
  }

  /** Resolve exactly one format/protocol/container tuple or fail closed. */
  resolve(descriptor: TicketProtocolDescriptor): TicketProtocolHandler {
    if (
      !descriptor ||
      typeof descriptor.format !== "string" ||
      !Number.isSafeInteger(descriptor.version) ||
      descriptor.version <= 0 ||
      !Number.isSafeInteger(descriptor.containerVersion) ||
      descriptor.containerVersion <= 0
    ) {
      throw new ProtocolDetectionError(
        "Protocol descriptor must contain format, positive protocol version, and positive container version.",
      );
    }
    const handler = this.#handlers.get(this.#key(
      descriptor.format,
      descriptor.version,
      descriptor.containerVersion,
    ));
    if (handler) return handler;

    const sameProtocol = [...this.#handlers.values()].some(
      entry => entry.format === descriptor.format && entry.version === descriptor.version,
    );
    if (!sameProtocol) {
      throw new UnsupportedProtocolVersionError(descriptor.format, descriptor.version);
    }
    throw new UnsupportedContainerVersionError(
      descriptor.format,
      descriptor.version,
      descriptor.containerVersion,
    );
  }

  /** Resolve the single registered container for a domain document. */
  resolveForDocument(format: string, version: number, containerVersion?: number): TicketProtocolHandler {
    if (containerVersion !== undefined) {
      return this.resolve({ format, version, containerVersion });
    }
    const candidates = [...this.#handlers.values()].filter(
      entry => entry.format === format && entry.version === version,
    );
    if (candidates.length === 0) throw new UnsupportedProtocolVersionError(format, version);
    if (candidates.length > 1) {
      throw new MajikTicketError(
        MAJIK_TICKET_ERROR.AMBIGUOUS_PROTOCOL,
        `Multiple container versions are registered for ${format} protocol ${version}; specify a containerVersion.`,
        { details: { format, version, containerVersions: candidates.map(entry => entry.containerVersion) } },
      );
    }
    return candidates[0]!;
  }

  /** List every registered exact handler tuple. */
  list(): readonly TicketProtocolDescriptor[] {
    return Object.freeze(
      [...this.#handlers.values()]
        .map(({ format, version, containerVersion }) => Object.freeze({ format, version, containerVersion }))
        .sort((left, right) =>
          left.format === right.format
            ? left.version === right.version
              ? left.containerVersion - right.containerVersion
              : left.version - right.version
            : left.format.localeCompare(right.format),
        ),
    );
  }

  #key(format: string, version: number, containerVersion: number): string {
    return format + "\u0000" + version + "\u0000" + containerVersion;
  }
}

function headerFromDecoded(value: unknown): TicketProtocolDescriptor {
  if (!(value instanceof Map)) {
    throw new ProtocolDetectionError("A binary ticket must begin with a CBOR map.");
  }
  const format = value.get(0);
  const version = value.get(1);
  const containerVersion = value.get(2);
  if (format !== MAJIK_TICKET_FORMAT) {
    throw new ProtocolDetectionError(`Input must declare the ${MAJIK_TICKET_FORMAT} format.`);
  }
  if (!Number.isSafeInteger(version) || (version as number) <= 0) {
    throw new ProtocolDetectionError("MJKTIX protocolVersion must be a positive safe integer.");
  }
  if (!Number.isSafeInteger(containerVersion) || (containerVersion as number) <= 0) {
    throw new ProtocolDetectionError("MJKTIX containerVersion must be a positive safe integer.");
  }
  return Object.freeze({
    format: MAJIK_TICKET_FORMAT,
    version: version as number,
    containerVersion: containerVersion as number,
  });
}

/**
 * Read the exact outer header from deterministic CBOR bytes or a structured
 * JSON-like header. Accessor properties, class instances, and missing version
 * fields are rejected without invoking caller code.
 */
export function readTicketProtocolHeader(input: unknown): TicketProtocolDescriptor {
  if (input instanceof Uint8Array || input instanceof ArrayBuffer) {
    return headerFromDecoded(decodeDeterministicCbor(input));
  }
  if (!isPlainRecord(input)) {
    throw new ProtocolDetectionError(
      "Protocol detection requires MJKTIX CBOR bytes or a plain structured header.",
    );
  }

  let format: unknown;
  let version: unknown;
  let containerVersion: unknown;
  try {
    const formatDescriptor = Object.getOwnPropertyDescriptor(input, "format");
    const versionDescriptor = Object.getOwnPropertyDescriptor(input, "protocolVersion");
    const containerDescriptor = Object.getOwnPropertyDescriptor(input, "containerVersion");
    format = formatDescriptor && "value" in formatDescriptor ? formatDescriptor.value : undefined;
    version = versionDescriptor && "value" in versionDescriptor ? versionDescriptor.value : undefined;
    containerVersion = containerDescriptor && "value" in containerDescriptor
      ? containerDescriptor.value
      : undefined;
  } catch {
    throw new ProtocolDetectionError("Protocol header could not be inspected safely.");
  }

  if (format !== MAJIK_TICKET_FORMAT) {
    throw new ProtocolDetectionError(`Input must declare the ${MAJIK_TICKET_FORMAT} format.`);
  }
  if (!Number.isSafeInteger(version) || (version as number) <= 0) {
    throw new ProtocolDetectionError("MJKTIX protocolVersion must be a positive safe integer.");
  }
  if (!Number.isSafeInteger(containerVersion) || (containerVersion as number) <= 0) {
    throw new ProtocolDetectionError("MJKTIX containerVersion must be a positive safe integer.");
  }
  return Object.freeze({
    format: MAJIK_TICKET_FORMAT,
    version: version as number,
    containerVersion: containerVersion as number,
  });
}
