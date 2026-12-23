import {
  HASH_ALGORITHM_ID,
  MajikHash,
  MajikSignatureRecordV2,
} from "@majikah/majik-signature";
import type { KeyId } from "@majikah/majik-key";
import {
  TICKET_REDEMPTION_RECEIPT_SCHEMA,
  TICKET_REDEMPTION_RECEIPT_VERSION,
  TICKET_REDEMPTION_RECEIPT_PURPOSE,
} from "../../domain/redemption-receipt.js";
import type {
  TicketRedemptionReceipt,
  TicketRedemptionReceiptPayload,
  TicketRedemptionReceiptSignerIdentity,
} from "../../domain/redemption-receipt.js";
import type { TicketUsagePolicy, TicketValidity } from "../../domain/validity.js";
import type { TicketDigest } from "../../identity/digests.js";
import { assertTicketDigest } from "../../identity/digests.js";
import {
  parseAuthorityId,
  parseAuthorityKeyId,
  parseMajikKeyFingerprint,
  parseRedemptionId,
  parseSignerId,
  parseTicketId,
  parseVerifierId,
} from "../../identity/ids.js";
import { MajikTicketValidationError, MAJIK_TICKET_ERROR } from "../../errors/errors.js";
import type { DeterministicCborValue } from "../../cbor/deterministic-cbor.js";
import { decodeDeterministicCbor, encodeDeterministicCbor } from "../../cbor/deterministic-cbor.js";
import { assertCanonicalUtcTimestamp, assertPositiveInteger } from "../../validation/common.js";
import { validateUsagePolicy } from "../../validation/ticket.js";

const RECEIPT_DOMAIN = new TextEncoder().encode("MajikTicket/MJKTIX/V1/redemption-receipt\0");
const RECEIPT_CONTENT_TYPE = "application/vnd.majikah.mjktix; purpose=" + TICKET_REDEMPTION_RECEIPT_PURPOSE;
const MAX_RECEIPT_BYTES = 524_288;
const MAX_RECEIPT_SIGNATURE_BYTES = 262_144;

type CborMap = Map<string | number, DeterministicCborValue>;

function fail(field: string, message: string): never {
  throw new MajikTicketValidationError(message, field, MAJIK_TICKET_ERROR.INVALID_TICKET);
}

function requireMap(value: unknown, field: string): CborMap {
  if (!(value instanceof Map)) fail(field, field + " must be a CBOR map.");
  return value as CborMap;
}

function requireText(value: unknown, field: string, maxLength = 512): string {
  if (typeof value !== "string" || value.length === 0 || value.length > maxLength || value.trim() !== value) {
    fail(field, field + " must be a bounded non-empty string.");
  }
  return value;
}

function requireBytes(value: unknown, field: string, maxLength: number): Uint8Array {
  if (!(value instanceof Uint8Array) || value.byteLength === 0 || value.byteLength > maxLength) {
    fail(field, field + " must be a non-empty bounded byte string.");
  }
  return Uint8Array.from(value as Uint8Array);
}

function requireInteger(value: unknown, field: string): number {
  if (typeof value !== "number") fail(field, field + " must be an integer.");
  assertPositiveInteger(value, field);
  return value;
}

function exactKeys(map: CborMap, keys: readonly (string | number)[], field: string): void {
  if (map.size !== keys.length || keys.some((key) => !map.has(key))) {
    fail(field, field + " contains missing or unexpected fields.");
  }
}

function asMap(entries: readonly (readonly [string | number, DeterministicCborValue])[]): CborMap {
  return new Map(entries);
}

function compareText(left: string, right: string): number {
  return left < right ? -1 : left > right ? 1 : 0;
}

function validateSignerIdentity(identity: TicketRedemptionReceiptSignerIdentity): void {
  parseSignerId(identity.signerId);
  parseAuthorityKeyId(identity.keyId);
  parseMajikKeyFingerprint(identity.keyFingerprint, "payload.signer.keyFingerprint");
  if (!Array.isArray(identity.algorithms) || identity.algorithms.length === 0 || identity.algorithms.length > 8) {
    fail("payload.signer.algorithms", "Receipt signer must declare between one and eight algorithms.");
  }
  const sorted = [...identity.algorithms].sort(compareText);
  if (new Set(sorted).size !== sorted.length || sorted.some((item) => typeof item !== "string" || item.length === 0)) {
    fail("payload.signer.algorithms", "Receipt signer algorithms must be unique non-empty identifiers.");
  }
}

/** Validate the complete standalone redemption-receipt claims before signature use. */
export function validateTicketRedemptionReceiptPayload(payload: TicketRedemptionReceiptPayload): void {
  if (!payload || payload.schema !== TICKET_REDEMPTION_RECEIPT_SCHEMA || payload.version !== TICKET_REDEMPTION_RECEIPT_VERSION) {
    fail("payload", "Unsupported redemption receipt schema or version.");
  }
  parseAuthorityId(payload.authorityId);
  parseTicketId(payload.ticketId);
  parseRedemptionId(payload.redemptionId);
  parseVerifierId(payload.verifierId);
  assertTicketDigest(payload.ticketDigest, "payload.ticketDigest");
  requireInteger(payload.ordinal, "payload.ordinal");
  assertCanonicalUtcTimestamp(payload.redeemedAt, "payload.redeemedAt");
  validateUsagePolicy(payload.usage);
  assertCanonicalUtcTimestamp(payload.validity.issuedAt, "payload.validity.issuedAt");
  assertCanonicalUtcTimestamp(payload.validity.expiresAt, "payload.validity.expiresAt");
  if (Date.parse(payload.validity.expiresAt) <= Date.parse(payload.validity.issuedAt)) {
    fail("payload.validity", "Receipt validity interval is invalid.");
  }
  if (payload.validity.notBefore !== undefined) {
    assertCanonicalUtcTimestamp(payload.validity.notBefore, "payload.validity.notBefore");
    if (Date.parse(payload.validity.notBefore) >= Date.parse(payload.validity.expiresAt)) {
      fail("payload.validity.notBefore", "Receipt notBefore must precede expiresAt.");
    }
  }
  validateSignerIdentity(payload.signer);
}

function validityToCbor(validity: TicketValidity): CborMap {
  return asMap([
    [0, validity.issuedAt],
    [1, validity.notBefore ?? null],
    [2, validity.expiresAt],
  ]);
}

function validityFromCbor(value: unknown): TicketValidity {
  const map = requireMap(value, "payload.validity");
  exactKeys(map, [0, 1, 2], "payload.validity");
  const issuedAt = requireText(map.get(0), "payload.validity.issuedAt", 32);
  const notBeforeValue = map.get(1);
  const expiresAt = requireText(map.get(2), "payload.validity.expiresAt", 32);
  const validity: TicketValidity = Object.freeze({
    issuedAt,
    ...(notBeforeValue !== null
      ? { notBefore: requireText(notBeforeValue, "payload.validity.notBefore", 32) }
      : {}),
    expiresAt,
  });
  assertCanonicalUtcTimestamp(validity.issuedAt, "payload.validity.issuedAt");
  assertCanonicalUtcTimestamp(validity.expiresAt, "payload.validity.expiresAt");
  if (validity.notBefore !== undefined) assertCanonicalUtcTimestamp(validity.notBefore, "payload.validity.notBefore");
  return validity;
}

function usageToCbor(usage: TicketUsagePolicy): CborMap {
  if (usage.mode === "limited") return asMap([[0, "limited"], [1, usage.maxRedemptions]]);
  return asMap([[0, usage.mode]]);
}

function usageFromCbor(value: unknown): TicketUsagePolicy {
  const map = requireMap(value, "payload.usage");
  const mode = requireText(map.get(0), "payload.usage.mode", 32);
  let usage: TicketUsagePolicy;
  if (mode === "single" || mode === "unlimited") {
    exactKeys(map, [0], "payload.usage");
    usage = { mode };
  } else if (mode === "limited") {
    exactKeys(map, [0, 1], "payload.usage");
    usage = { mode, maxRedemptions: requireInteger(map.get(1), "payload.usage.maxRedemptions") };
  } else {
    fail("payload.usage.mode", "Unsupported receipt usage policy.");
  }
  validateUsagePolicy(usage);
  return Object.freeze(usage);
}

function digestToCbor(digest: TicketDigest): CborMap {
  assertTicketDigest(digest, "payload.ticketDigest");
  const value = digest.toCBOR();
  return asMap([["alg", value.alg], ["hash", Uint8Array.from(value.hash)]]);
}

function digestFromCbor(value: unknown): TicketDigest {
  const map = requireMap(value, "payload.ticketDigest");
  exactKeys(map, ["alg", "hash"], "payload.ticketDigest");
  const alg = requireText(map.get("alg"), "payload.ticketDigest.alg", 128);
  const hash = requireBytes(map.get("hash"), "payload.ticketDigest.hash", 128);
  let digest: MajikHash;
  try {
    digest = MajikHash.fromCBOR({ alg, hash });
  } catch (cause) {
    throw new MajikTicketValidationError("Receipt ticket digest is malformed.", "payload.ticketDigest", MAJIK_TICKET_ERROR.INVALID_TICKET, cause);
  }
  assertTicketDigest(digest, "payload.ticketDigest");
  return digest;
}

function signerToCbor(signer: TicketRedemptionReceiptSignerIdentity): CborMap {
  validateSignerIdentity(signer);
  return asMap([
    [0, signer.signerId],
    [1, signer.keyId],
    [2, signer.keyFingerprint],
    [3, [...signer.algorithms].sort(compareText)],
  ]);
}

function signerFromCbor(value: unknown): TicketRedemptionReceiptSignerIdentity {
  const map = requireMap(value, "payload.signer");
  exactKeys(map, [0, 1, 2, 3], "payload.signer");
  const rawAlgorithms = map.get(3);
  if (!Array.isArray(rawAlgorithms) || rawAlgorithms.length === 0 || rawAlgorithms.length > 8) {
    fail("payload.signer.algorithms", "Receipt signer algorithm list is invalid.");
  }
  const algorithms = rawAlgorithms.map((entry, index) => requireText(entry, "payload.signer.algorithms[" + index + "]", 128)) as KeyId[];
  if (algorithms.some((entry, index) => index > 0 && compareText(algorithms[index - 1]!, entry) >= 0)) {
    fail("payload.signer.algorithms", "Receipt signer algorithms must be unique and sorted.");
  }
  const signer: TicketRedemptionReceiptSignerIdentity = Object.freeze({
    signerId: parseSignerId(map.get(0)),
    keyId: parseAuthorityKeyId(map.get(1)),
    keyFingerprint: parseMajikKeyFingerprint(map.get(2), "payload.signer.keyFingerprint"),
    algorithms: Object.freeze(algorithms),
  });
  validateSignerIdentity(signer);
  return signer;
}

function payloadToCbor(payload: TicketRedemptionReceiptPayload): CborMap {
  validateTicketRedemptionReceiptPayload(payload);
  return asMap([
    [0, payload.schema],
    [1, payload.version],
    [2, payload.authorityId],
    [3, payload.ticketId],
    [4, digestToCbor(payload.ticketDigest)],
    [5, payload.redemptionId],
    [6, payload.verifierId],
    [7, payload.ordinal],
    [8, payload.redeemedAt],
    [9, usageToCbor(payload.usage)],
    [10, signerToCbor(payload.signer)],
    [11, validityToCbor(payload.validity)],
  ]);
}

function payloadFromCbor(value: unknown): TicketRedemptionReceiptPayload {
  const map = requireMap(value, "payload");
  exactKeys(map, [0,1,2,3,4,5,6,7,8,9,10,11], "payload");
  const payload: TicketRedemptionReceiptPayload = Object.freeze({
    schema: requireText(map.get(0), "payload.schema", 64) as TicketRedemptionReceiptPayload["schema"],
    version: requireInteger(map.get(1), "payload.version") as TicketRedemptionReceiptPayload["version"],
    authorityId: parseAuthorityId(map.get(2)),
    ticketId: parseTicketId(map.get(3)),
    ticketDigest: digestFromCbor(map.get(4)),
    redemptionId: parseRedemptionId(map.get(5)),
    verifierId: parseVerifierId(map.get(6)),
    ordinal: requireInteger(map.get(7), "payload.ordinal"),
    redeemedAt: requireText(map.get(8), "payload.redeemedAt", 32),
    usage: usageFromCbor(map.get(9)),
    signer: signerFromCbor(map.get(10)),
    validity: validityFromCbor(map.get(11)),
  });
  validateTicketRedemptionReceiptPayload(payload);
  return payload;
}

/** Build domain-separated canonical bytes that the receipt signer must sign. */
export function buildTicketRedemptionReceiptSigningBytes(
  payload: TicketRedemptionReceiptPayload,
): Uint8Array {
  const encoded = encodeDeterministicCbor(payloadToCbor(payload));
  const result = new Uint8Array(RECEIPT_DOMAIN.byteLength + encoded.byteLength);
  result.set(RECEIPT_DOMAIN, 0);
  result.set(encoded, RECEIPT_DOMAIN.byteLength);
  return result;
}

/** Validate the receipt structure and all signature-record metadata bindings. */
export function validateTicketRedemptionReceipt(receipt: TicketRedemptionReceipt): void {
  if (!receipt || typeof receipt !== "object") fail("receipt", "Receipt must be an object.");
  validateTicketRedemptionReceiptPayload(receipt.payload);
  const signature = receipt.signature;
  if (
    !signature ||
    signature.provider !== "@majikah/majik-signature" ||
    signature.version !== 2 ||
    !(signature.value instanceof Uint8Array) ||
    signature.value.byteLength === 0 ||
    signature.value.byteLength > MAX_RECEIPT_SIGNATURE_BYTES
  ) {
    fail("signature", "Receipt signature must contain bounded Majik Signature V2 CBOR bytes.");
  }
  let record: MajikSignatureRecordV2;
  try {
    record = MajikSignatureRecordV2.fromCBOR(Uint8Array.from(signature.value));
  } catch (cause) {
    throw new MajikTicketValidationError("Receipt signature record is malformed.", "signature", MAJIK_TICKET_ERROR.INVALID_SIGNATURE, cause);
  }
  const expectedAlgorithms = [...receipt.payload.signer.algorithms].sort(compareText);
  const actualAlgorithms = [...record.algorithms].sort(compareText);
  if (
    record.contentType !== RECEIPT_CONTENT_TYPE ||
    record.signerId !== receipt.payload.signer.keyFingerprint ||
    record.timestamp !== receipt.payload.redeemedAt ||
    record.validUntil !== undefined ||
    record.contentHash.alg !== HASH_ALGORITHM_ID.SHA3_512 ||
    actualAlgorithms.length !== expectedAlgorithms.length ||
    actualAlgorithms.some((item, index) => item !== expectedAlgorithms[index])
  ) {
    fail("signature", "Receipt signature metadata does not match its purpose, signer, timestamp, hash, or exact algorithm set.");
  }
}

/** Serialize a signed receipt as deterministic V1 CBOR for export/import. */
export function serializeTicketRedemptionReceipt(receipt: TicketRedemptionReceipt): Uint8Array {
  validateTicketRedemptionReceipt(receipt);
  const output = encodeDeterministicCbor(asMap([
    [0, TICKET_REDEMPTION_RECEIPT_SCHEMA],
    [1, TICKET_REDEMPTION_RECEIPT_VERSION],
    [2, payloadToCbor(receipt.payload)],
    [3, Uint8Array.from(receipt.signature.value as Uint8Array)],
  ]));
  if (output.byteLength > MAX_RECEIPT_BYTES) {
    throw new MajikTicketValidationError("Receipt exceeds the maximum serialized size.", "receipt", MAJIK_TICKET_ERROR.INPUT_LIMIT_EXCEEDED);
  }
  return output;
}

/** Parse one strict deterministic V1 receipt without asserting signer trust. */
export function parseTicketRedemptionReceipt(input: Uint8Array | ArrayBuffer): TicketRedemptionReceipt {
  const bytes = input instanceof Uint8Array ? input : new Uint8Array(input);
  if (bytes.byteLength > MAX_RECEIPT_BYTES) {
    throw new MajikTicketValidationError("Receipt exceeds the maximum serialized size.", "receipt", MAJIK_TICKET_ERROR.INPUT_LIMIT_EXCEEDED);
  }
  const map = requireMap(decodeDeterministicCbor(bytes), "receipt");
  exactKeys(map, [0,1,2,3], "receipt");
  if (
    map.get(0) !== TICKET_REDEMPTION_RECEIPT_SCHEMA ||
    map.get(1) !== TICKET_REDEMPTION_RECEIPT_VERSION
  ) {
    fail("receipt", "Unsupported redemption receipt schema or version.");
  }
  const receipt: TicketRedemptionReceipt = Object.freeze({
    payload: payloadFromCbor(map.get(2)),
    signature: Object.freeze({
      provider: "@majikah/majik-signature",
      version: 2,
      value: requireBytes(map.get(3), "signature", MAX_RECEIPT_SIGNATURE_BYTES),
    }),
  });
  validateTicketRedemptionReceipt(receipt);
  return receipt;
}

/** Shared purpose string for signer adapters and receipt verification. */
export function ticketRedemptionReceiptContentType(): string {
  return "application/vnd.majikah.mjktix; purpose=" + TICKET_REDEMPTION_RECEIPT_PURPOSE;
}
