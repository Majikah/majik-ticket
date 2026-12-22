import type { MajikKeyFingerprint } from "@majikah/majik-key";
import { MajikTicketValidationError, MAJIK_TICKET_ERROR } from "../errors/errors.js";

declare const uuidV4Brand: unique symbol;
declare const eventIdBrand: unique symbol;
declare const ticketIdBrand: unique symbol;
declare const redemptionIdBrand: unique symbol;
declare const authorityIdBrand: unique symbol;
declare const issuerIdBrand: unique symbol;
declare const signerIdBrand: unique symbol;
declare const authorityKeyIdBrand: unique symbol;
declare const verifierIdBrand: unique symbol;

/** Canonical lowercase RFC 9562 UUID version 4 string. */
export type UUIDv4 = string & { readonly [uuidV4Brand]: true };
/** Stable UUIDv4 identifying one event occurrence. */
export type EventId = UUIDv4 & { readonly [eventIdBrand]: true };
/** UUIDv4 generated for a ticket draft before any signature is collected. */
export type TicketId = UUIDv4 & { readonly [ticketIdBrand]: true };
/** UUIDv4 identifying one redemption attempt. */
export type RedemptionId = UUIDv4 & { readonly [redemptionIdBrand]: true };

/** Opaque authority-principal identifier; not an event or key identifier. */
export type AuthorityId = string & { readonly [authorityIdBrand]: true };
/** Opaque issuer-principal identifier. */
export type IssuerId = string & { readonly [issuerIdBrand]: true };
/** Stable identity for one signer within an authority's scope. */
export type SignerId = string & { readonly [signerIdBrand]: true };
/** Identifier for one key entry in an authority's key manifest. */
export type AuthorityKeyId = string & { readonly [authorityKeyIdBrand]: true };
/** Stable identity for one verifier/scanner installation. */
export type VerifierId = string & { readonly [verifierIdBrand]: true };

const UUID_V4_PATTERN =
  /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/;

/** Parse and validate a canonical lowercase UUIDv4 value. */
export function parseUuidV4(value: unknown, field = "id"): UUIDv4 {
  if (typeof value !== "string" || !UUID_V4_PATTERN.test(value)) {
    throw new MajikTicketValidationError(
      `${field} must be a canonical lowercase UUIDv4 string.`,
      field,
      MAJIK_TICKET_ERROR.INVALID_IDENTIFIER,
    );
  }
  return value as UUIDv4;
}

/** Parse the permanent UUIDv4 identity of one event occurrence. */
export function parseEventId(value: unknown): EventId {
  return parseUuidV4(value, "eventId") as EventId;
}

/** Parse the UUIDv4 identity assigned to one ticket before signing. */
export function parseTicketId(value: unknown): TicketId {
  return parseUuidV4(value, "ticketId") as TicketId;
}

/** Parse the UUIDv4 identity of one redemption operation. */
export function parseRedemptionId(value: unknown): RedemptionId {
  return parseUuidV4(value, "redemptionId") as RedemptionId;
}

function parseOpaqueId<T extends string>(value: unknown, field: string): T {
  if (
    typeof value !== "string" ||
    value.length === 0 ||
    value.trim() !== value ||
    value.length > 256 ||
    /[\u0000-\u001f\u007f]/.test(value)
  ) {
    throw new MajikTicketValidationError(
      `${field} must be a non-empty, bounded opaque identifier.`,
      field,
      MAJIK_TICKET_ERROR.INVALID_IDENTIFIER,
    );
  }
  return value as T;
}

/** Parse a generic authority-principal identifier. */
export const parseAuthorityId = (value: unknown): AuthorityId =>
  parseOpaqueId<AuthorityId>(value, "authorityId");
/** Parse an issuer-principal identifier. */
export const parseIssuerId = (value: unknown): IssuerId =>
  parseOpaqueId<IssuerId>(value, "issuerId");
/** Parse a stable signer identifier. */
export const parseSignerId = (value: unknown): SignerId =>
  parseOpaqueId<SignerId>(value, "signerId");
/** Parse an authority-manifest key identifier. */
export const parseAuthorityKeyId = (value: unknown): AuthorityKeyId =>
  parseOpaqueId<AuthorityKeyId>(value, "authorityKeyId");
/** Parse a verifier/scanner identifier. */
export const parseVerifierId = (value: unknown): VerifierId =>
  parseOpaqueId<VerifierId>(value, "verifierId");

/**
 * Parse the canonical Base64 SHA-256 X25519 identity fingerprint used by
 * MajikKey and exposed as the signerId by Majik Signature V2 records.
 */
export function parseMajikKeyFingerprint(
  value: unknown,
  field = "keyFingerprint",
): MajikKeyFingerprint {
  if (typeof value !== "string" || !/^[A-Za-z0-9+/]{43}=$/.test(value)) {
    throw new MajikTicketValidationError(
      `${field} must be a canonical Base64-encoded 32-byte MajikKey fingerprint.`,
      field,
      MAJIK_TICKET_ERROR.INVALID_IDENTIFIER,
    );
  }
  try {
    const decoded = atob(value);
    if (decoded.length !== 32 || btoa(decoded) !== value) {
      throw new Error("Fingerprint is not canonical Base64.");
    }
  } catch (cause) {
    throw new MajikTicketValidationError(
      `${field} must be a canonical Base64-encoded 32-byte MajikKey fingerprint.`,
      field,
      MAJIK_TICKET_ERROR.INVALID_IDENTIFIER,
      cause,
    );
  }
  return value as MajikKeyFingerprint;
}

/** Cryptographically secure random-byte source used by the UUIDv4 generator. */
export type RandomBytesSource = (length: number) => Uint8Array;

function webCryptoRandomBytes(length: number): Uint8Array {
  const cryptoProvider = globalThis.crypto;
  if (!cryptoProvider || typeof cryptoProvider.getRandomValues !== "function") {
    throw new Error("A cryptographically secure Web Crypto provider is required.");
  }
  return cryptoProvider.getRandomValues(new Uint8Array(length));
}

/** Injectable UUIDv4 generator. Production defaults exclusively to Web Crypto. */
export class UUIDv4Generator {
  readonly #randomBytes: RandomBytesSource;

  constructor(randomBytes: RandomBytesSource = webCryptoRandomBytes) {
    this.#randomBytes = randomBytes;
  }

  /** Generate a UUIDv4 using 122 random bits plus the RFC version/variant bits. */
  generate(): UUIDv4 {
    const supplied = this.#randomBytes(16);
    if (!(supplied instanceof Uint8Array) || supplied.byteLength !== 16) {
      throw new Error("The UUID random-byte provider must return exactly 16 bytes.");
    }
    const bytes = Uint8Array.from(supplied);
    bytes[6] = (bytes[6] & 0x0f) | 0x40;
    bytes[8] = (bytes[8] & 0x3f) | 0x80;
    const hex = Array.from(bytes, (byte) => byte.toString(16).padStart(2, "0")).join("");
    const value = [
      hex.slice(0, 8),
      hex.slice(8, 12),
      hex.slice(12, 16),
      hex.slice(16, 20),
      hex.slice(20),
    ].join("-");
    return parseUuidV4(value);
  }
}

/** ID-generation port consumed by factories and stateful services. */
export interface IdentifierProvider {
  createEventId(): EventId;
  createTicketId(): TicketId;
  createRedemptionId(): RedemptionId;
}

/** Default CSPRNG-backed identifier provider. */
export class CryptoIdentifierProvider implements IdentifierProvider {
  readonly #uuid: UUIDv4Generator;

  constructor(generator = new UUIDv4Generator()) {
    this.#uuid = generator;
  }

  createEventId(): EventId {
    return this.#uuid.generate() as EventId;
  }

  createTicketId(): TicketId {
    return this.#uuid.generate() as TicketId;
  }

  createRedemptionId(): RedemptionId {
    return this.#uuid.generate() as RedemptionId;
  }
}
