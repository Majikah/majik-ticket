import {
  HASH_ALGORITHM_ID,
  MajikHash,
  MajikSignatureEnvelopeV2,
  MajikSignatureRecordV2,
} from "@majikah/majik-signature";
import type { KeyId } from "@majikah/majik-key";
import {
  MajikTicketValidationError,
  MAJIK_TICKET_ERROR,
  type MajikTicketErrorCode,
} from "../../errors/errors.js";
import {
  parseAuthorityId,
  parseAuthorityKeyId,
  parseEventId,
  parseIssuerId,
  parseMajikKeyFingerprint,
  parseSignerId,
  parseTicketId,
} from "../../identity/ids.js";
import { assertTicketDigest } from "../../identity/digests.js";
import type { TicketDigest } from "../../identity/digests.js";
import type {
  AuthorityContextReference,
  TicketDocumentData,
  TicketExtension,
  TicketMetadata,
} from "../../domain/types.js";
import type {
  TicketHolderPolicy,
  TicketSignerRole,
  TicketSigningPolicy,
  StaffSignerPolicy,
} from "../../domain/policy.js";
import type { TicketUsagePolicy, TicketValidity } from "../../domain/validity.js";
import type {
  OpaqueSignatureArtifact,
  TicketFinalizationAttestationReference,
  TicketProofBundle,
  TicketSignerProofReference,
} from "../../domain/proofs.js";
import type { TicketProfileDescriptor, TicketProfileId } from "../../domain/profiles.js";
import { majikTicketSignatureContentType } from "../../domain/signature-content-type.js";
import {
  MajikTicketDocument,
  projectTicketProfile,
} from "../../domain/ticket-document.js";
import type { TicketProfileRegistry } from "../../profiles/registry.js";
import { createDefaultTicketProfileRegistry } from "../../profiles/registry.js";
import {
  encodeDeterministicCbor,
  decodeDeterministicCbor,
} from "../../cbor/deterministic-cbor.js";
import type { DeterministicCborValue } from "../../cbor/deterministic-cbor.js";
import { assertSafePublicJsonKey, isPlainRecord } from "../../validation/common.js";
import { validateTicketDocumentData } from "../../validation/ticket.js";
import { TICKET_PROFILE_IDS } from "../../domain/profiles.js";
import { encodeTicketMetadataCbor, decodeTicketMetadataCbor } from "./metadata-codec.js";

type CborMap = Map<string | number, DeterministicCborValue>;
type StringMap = Map<string, DeterministicCborValue>;

const FORMAT = "MJKTIX";
const PROTOCOL_VERSION = 1;
const CONTAINER_VERSION = 1;
const PAYLOAD_SCHEMA = "MJKTIX-PAYLOAD";
const PAYLOAD_SCHEMA_VERSION = 1;
const PAYLOAD_DOMAIN = new TextEncoder().encode("MajikTicket/MJKTIX/V1/payload\0");
const DOCUMENT_DOMAIN = new TextEncoder().encode("MajikTicket/MJKTIX/V1/document\0");
const MAX_ENVELOPE_BYTES = 2_097_152;
const MAX_ATTESTATION_BYTES = 262_144;
const MAX_PROFILE_DATA_BYTES = 1_048_576;

function invalid(
  field: string,
  message: string,
  code: MajikTicketErrorCode = MAJIK_TICKET_ERROR.INVALID_TICKET,
): never {
  throw new MajikTicketValidationError(message, field, code);
}

function requireMap(value: unknown, field: string): CborMap {
  if (!(value instanceof Map)) invalid(field, field + " must be a CBOR map.", MAJIK_TICKET_ERROR.INVALID_CBOR);
  return value as CborMap;
}

function requireArray(value: unknown, field: string): readonly unknown[] {
  if (!Array.isArray(value)) invalid(field, field + " must be a CBOR array.", MAJIK_TICKET_ERROR.INVALID_CBOR);
  return value as readonly unknown[];
}

function required(map: CborMap, key: string | number, field: string): DeterministicCborValue {
  if (!map.has(key)) invalid(field, field + " is required.", MAJIK_TICKET_ERROR.INVALID_CBOR);
  return map.get(key)!;
}

function optional(map: CborMap, key: string | number): DeterministicCborValue | undefined {
  return map.has(key) ? map.get(key) : undefined;
}

function exactKeys(
  map: CborMap,
  allowed: readonly (string | number)[],
  requiredKeys: readonly (string | number)[],
  field: string,
): void {
  const allowedSet = new Set(allowed);
  for (const key of map.keys()) {
    if (!allowedSet.has(key)) {
      invalid(field, field + " contains an unknown field: " + String(key), MAJIK_TICKET_ERROR.INVALID_CBOR);
    }
  }
  for (const key of requiredKeys) {
    if (!map.has(key)) {
      invalid(field, field + " is missing required field " + String(key), MAJIK_TICKET_ERROR.INVALID_CBOR);
    }
  }
}

function readText(value: unknown, field: string, maxLength = 16_384): string {
  if (typeof value !== "string" || value.length === 0 || value.length > maxLength || value.trim() !== value) {
    invalid(field, field + " must be a non-empty bounded text string.", MAJIK_TICKET_ERROR.INVALID_CBOR);
  }
  return value as string;
}

function readBoolean(value: unknown, field: string): boolean {
  if (typeof value !== "boolean") invalid(field, field + " must be a boolean.", MAJIK_TICKET_ERROR.INVALID_CBOR);
  return value as boolean;
}

function readPositiveInteger(value: unknown, field: string): number {
  if (typeof value !== "number" || !Number.isSafeInteger(value) || value <= 0) {
    invalid(field, field + " must be a positive safe integer.", MAJIK_TICKET_ERROR.INVALID_CBOR);
  }
  return value as number;
}

function readCanonicalV1Timestamp(value: unknown, field: string): string {
  if (
    typeof value !== "string" ||
    !/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}\.\d{3}Z$/.test(value)
  ) {
    invalid(field, field + " must use canonical UTC ISO 8601 with exactly three millisecond digits.", MAJIK_TICKET_ERROR.INVALID_CBOR);
  }
  const parsed = Date.parse(value);
  if (!Number.isFinite(parsed) || new Date(parsed).toISOString() !== value) {
    invalid(field, field + " is not a valid canonical UTC timestamp.", MAJIK_TICKET_ERROR.INVALID_CBOR);
  }
  return value;
}

function assertV1Timestamp(value: string, field: string): void {
  readCanonicalV1Timestamp(value, field);
}

function uuidToBytes(value: string, field: string): Uint8Array {
  parseTicketId(value);
  const compact = value.replace(/-/g, "");
  const bytes = new Uint8Array(16);
  for (let index = 0; index < 16; index += 1) {
    bytes[index] = Number.parseInt(compact.slice(index * 2, index * 2 + 2), 16);
  }
  return bytes;
}

function uuidFromBytes(value: unknown, field: string): string {
  if (!(value instanceof Uint8Array) || value.byteLength !== 16) {
    invalid(field, field + " must be a 16-byte UUID byte string.", MAJIK_TICKET_ERROR.INVALID_CBOR);
  }
  const hex = Array.from(value as Uint8Array, byte => byte.toString(16).padStart(2, "0")).join("");
  return [
    hex.slice(0, 8), hex.slice(8, 12), hex.slice(12, 16),
    hex.slice(16, 20), hex.slice(20, 32),
  ].join("-");
}

function compareUtf8(left: string, right: string): number {
  const encoder = new TextEncoder();
  const a = encoder.encode(left);
  const b = encoder.encode(right);
  const length = Math.min(a.length, b.length);
  for (let index = 0; index < length; index += 1) {
    if (a[index] !== b[index]) return a[index]! - b[index]!;
  }
  return a.length - b.length;
}

function readSortedTextArray(
  value: unknown,
  field: string,
  maximumEntries: number,
  allowEmpty = false,
): string[] {
  const items = requireArray(value, field);
  if (items.length > maximumEntries) {
    invalid(field, field + " exceeds its maximum entry count.", MAJIK_TICKET_ERROR.INPUT_LIMIT_EXCEEDED);
  }
  if (!allowEmpty && items.length === 0) {
    invalid(field, field + " must contain at least one entry.", MAJIK_TICKET_ERROR.INVALID_POLICY);
  }
  const result = items.map((item, index) => readText(item, field + "[" + index + "]", 128));
  for (let index = 1; index < result.length; index += 1) {
    if (compareUtf8(result[index - 1]!, result[index]!) >= 0) {
      invalid(field, field + " must be unique and sorted by ascending UTF-8 byte order.", MAJIK_TICKET_ERROR.INVALID_CBOR);
    }
  }
  return result;
}

function asMap(entries: readonly (readonly [string | number, DeterministicCborValue])[]): CborMap {
  return new Map(entries);
}

function digestToCbor(value: TicketDigest, field: string): CborMap {
  assertTicketDigest(value, field);
  const json = value.toCBOR();
  return asMap([
    ["alg", json.alg],
    ["hash", Uint8Array.from(json.hash)],
  ]);
}

function digestFromCbor(value: unknown, field: string): TicketDigest {
  const map = requireMap(value, field);
  exactKeys(map, ["alg", "hash"], ["alg", "hash"], field);
  const algorithm = readText(map.get("alg"), field + ".alg", 128);
  const hash = map.get("hash");
  if (!(hash instanceof Uint8Array) || hash.byteLength > 1_048_576) {
    invalid(field + ".hash", field + ".hash must be a bounded native CBOR byte string.", MAJIK_TICKET_ERROR.INVALID_CBOR);
  }
  let digest: MajikHash;
  try {
    digest = MajikHash.fromCBOR({ alg: algorithm, hash: Uint8Array.from(hash as Uint8Array) });
  } catch (cause) {
    throw new MajikTicketValidationError(
      field + " is not a valid MajikHash CBOR value.",
      field,
      MAJIK_TICKET_ERROR.INVALID_CBOR,
      cause,
    );
  }
  assertTicketDigest(digest, field);
  return digest;
}

function jsonToCbor(
  value: unknown,
  field: string,
  depth = 0,
  ancestors: Set<object> = new Set(),
): DeterministicCborValue {
  if (depth > 12) invalid(field, field + " exceeds the maximum JSON nesting depth.");
  if (value === null || typeof value === "boolean" || typeof value === "string") return value;
  if (typeof value === "number") {
    if (!Number.isSafeInteger(value)) invalid(field, field + " must use safe integers; floating-point values are forbidden.");
    return value;
  }
  if (Array.isArray(value)) {
    if (ancestors.has(value)) invalid(field, field + " must not contain cycles.");
    let keys: PropertyKey[];
    try {
      keys = Reflect.ownKeys(value);
    } catch {
      invalid(field, field + " array could not be inspected safely.");
    }
    for (const key of keys) {
      if (key === "length") continue;
      if (typeof key !== "string" || !/^(0|[1-9][0-9]*)$/.test(key) || Number(key) >= value.length) {
        invalid(field, field + " arrays must not contain extra or symbol properties.");
      }
      const descriptor = Object.getOwnPropertyDescriptor(value, key);
      if (!descriptor || !("value" in descriptor) || !descriptor.enumerable) {
        invalid(field, field + " arrays must contain only enumerable data elements.");
      }
    }
    ancestors.add(value);
    const output: DeterministicCborValue[] = [];
    for (let index = 0; index < value.length; index += 1) {
      const descriptor = Object.getOwnPropertyDescriptor(value, String(index));
      if (!descriptor || !("value" in descriptor) || !descriptor.enumerable || descriptor.value === undefined) {
        invalid(field, field + " must be a dense JSON array without undefined values.");
      }
      output.push(jsonToCbor(descriptor.value, field + "[" + index + "]", depth + 1, ancestors));
    }
    ancestors.delete(value);
    return output;
  }
  if (isPlainRecord(value)) {
    if (ancestors.has(value)) invalid(field, field + " must not contain cycles.");
    ancestors.add(value);
    const output: StringMap = new Map();
    for (const key of Object.keys(value)) {
      if (key === "__proto__" || key === "constructor" || key === "prototype") {
        invalid(field, field + " contains a disallowed JSON object key.");
      }
      assertSafePublicJsonKey(key, field + "." + key);
      const child = value[key];
      // Undefined object properties are omitted from the V1 JSON-like form.
      if (child === undefined) continue;
      output.set(key, jsonToCbor(child, field + "." + key, depth + 1, ancestors));
    }
    ancestors.delete(value);
    return output;
  }
  invalid(field, field + " must contain JSON-compatible values only.");
}

function cborToJson(value: DeterministicCborValue, field: string, depth = 0): unknown {
  if (depth > 12) invalid(field, field + " exceeds the maximum JSON nesting depth.", MAJIK_TICKET_ERROR.INVALID_CBOR);
  if (value === null || typeof value === "boolean" || typeof value === "string" || typeof value === "number") return value;
  if (value instanceof Uint8Array) {
    invalid(field, field + " cannot contain an untyped CBOR byte string.", MAJIK_TICKET_ERROR.INVALID_CBOR);
  }
  if (Array.isArray(value)) {
    return value.map((child, index) => cborToJson(child, field + "[" + index + "]", depth + 1));
  }
  if (value instanceof Map) {
    const result = Object.create(null) as Record<string, unknown>;
    for (const [key, child] of value.entries()) {
      if (typeof key !== "string") invalid(field, field + " must use text keys.", MAJIK_TICKET_ERROR.INVALID_CBOR);
      if (key === "__proto__" || key === "constructor" || key === "prototype") {
        invalid(field, field + " contains a disallowed object key.", MAJIK_TICKET_ERROR.INVALID_CBOR);
      }
      assertSafePublicJsonKey(key as string, field + "." + String(key), MAJIK_TICKET_ERROR.INVALID_CBOR);
      result[key as string] = cborToJson(child, field + "." + String(key), depth + 1);
    }
    return result;
  }
  invalid(field, field + " contains an unsupported CBOR value.", MAJIK_TICKET_ERROR.INVALID_CBOR);
}

function assertProfileV1Timestamps(
  profile: TicketProfileDescriptor,
  data: unknown,
  field: string,
): void {
  if (!isPlainRecord(data)) invalid(field, field + " must be a plain object.");

  const assertTimestamp = (value: unknown, timestampField: string): void => {
    if (typeof value !== "string") {
      invalid(timestampField, timestampField + " must be a canonical V1 timestamp.");
    }
    assertV1Timestamp(value, timestampField);
  };
  const assertWindow = (name: "claimWindow" | "accessWindow"): void => {
    const window = data[name];
    if (!isPlainRecord(window)) {
      invalid(field + "." + name, field + "." + name + " must be an object.");
    }
    assertTimestamp(window.startsAt, field + "." + name + ".startsAt");
    assertTimestamp(window.endsAt, field + "." + name + ".endsAt");
  };

  switch (profile.id) {
    case TICKET_PROFILE_IDS.BOARDING:
      assertTimestamp(data.departureAt, field + ".departureAt");
      break;
    case TICKET_PROFILE_IDS.RESERVATION:
      assertTimestamp(data.startsAt, field + ".startsAt");
      assertTimestamp(data.endsAt, field + ".endsAt");
      break;
    case TICKET_PROFILE_IDS.CLAIM:
      assertWindow("claimWindow");
      break;
    case TICKET_PROFILE_IDS.ACCESS_PASS:
      assertWindow("accessWindow");
      break;
    default:
      break;
  }
}

function profileDataToCbor(profile: TicketProfileDescriptor, data: unknown): StringMap {
  if (!isPlainRecord(data)) invalid("profileData", "profileData must be a plain object.");
  assertProfileV1Timestamps(profile, data, "profileData");
  const output: StringMap = new Map();
  for (const key of Object.keys(data)) {
    assertSafePublicJsonKey(key, "profileData." + key);
    const value = data[key];
    if (value === undefined) continue;
    if (profile.id === TICKET_PROFILE_IDS.EVENT_ENTRY && key === "eventId") {
      output.set(key, uuidToBytes(parseEventId(value), "profileData.eventId"));
    } else {
      output.set(key, jsonToCbor(value, "profileData." + key));
    }
  }
  if (encodeDeterministicCbor(output).byteLength > MAX_PROFILE_DATA_BYTES) {
    invalid("profileData", "Encoded profileData exceeds the 1 MiB V1 limit.", MAJIK_TICKET_ERROR.INPUT_LIMIT_EXCEEDED);
  }
  return output;
}

function profileDataFromCbor(profile: TicketProfileDescriptor, value: unknown): Record<string, unknown> {
  const map = requireMap(value, "payload.profileData");
  if (encodeDeterministicCbor(map).byteLength > 1_048_576) {
    invalid("payload.profileData", "Encoded profileData exceeds the 1 MiB V1 limit.", MAJIK_TICKET_ERROR.INPUT_LIMIT_EXCEEDED);
  }
  const output = Object.create(null) as Record<string, unknown>;
  for (const [key, child] of map.entries()) {
    if (typeof key !== "string") invalid("payload.profileData", "profileData map keys must be text.", MAJIK_TICKET_ERROR.INVALID_CBOR);
    if (key === "__proto__" || key === "constructor" || key === "prototype") {
      invalid("payload.profileData", "profileData contains a disallowed key.", MAJIK_TICKET_ERROR.INVALID_CBOR);
    }
    assertSafePublicJsonKey(key, "payload.profileData." + key, MAJIK_TICKET_ERROR.INVALID_CBOR);
    if (profile.id === TICKET_PROFILE_IDS.EVENT_ENTRY && key === "eventId") {
      output[key] = parseEventId(uuidFromBytes(child, "payload.profileData.eventId"));
    } else {
      output[key] = cborToJson(child, "payload.profileData." + key);
    }
  }
  assertProfileV1Timestamps(profile, output, "payload.profileData");
  return output;
}

function metadataToCbor(metadata: TicketMetadata | undefined): StringMap | undefined {
  return encodeTicketMetadataCbor(metadata);
}

function metadataFromCbor(value: unknown): TicketMetadata {
  return decodeTicketMetadataCbor(value);
}

function staffToCbor(policy: StaffSignerPolicy): CborMap {
  if (policy.mode === "none") return asMap([[0, "none"]]);
  if (policy.mode === "explicit") {
    return asMap([[0, "explicit"], [1, [...policy.requiredSignerIds].sort(compareUtf8)]]);
  }
  if (policy.mode === "all-of") {
    return asMap([[0, "all-of"], [1, policy.groupId], [2, policy.rosterVersion]]);
  }
  return asMap([[0, "threshold"], [1, policy.groupId], [2, policy.rosterVersion], [3, policy.requiredCount]]);
}

function staffFromCbor(value: unknown): StaffSignerPolicy {
  const map = requireMap(value, "payload.signingPolicy.staff");
  const mode = readText(required(map, 0, "payload.signingPolicy.staff.mode"), "payload.signingPolicy.staff.mode", 32);
  if (mode === "none") {
    exactKeys(map, [0], [0], "payload.signingPolicy.staff");
    return { mode: "none" };
  }
  if (mode === "explicit") {
    exactKeys(map, [0,1], [0,1], "payload.signingPolicy.staff");
    return {
      mode: "explicit",
      requiredSignerIds: readSortedTextArray(
        map.get(1),
        "payload.signingPolicy.staff.requiredSignerIds",
        128,
      ).map(item => parseSignerId(item)),
    };
  }
  if (mode === "all-of") {
    exactKeys(map, [0,1,2], [0,1,2], "payload.signingPolicy.staff");
    return {
      mode: "all-of",
      groupId: readText(map.get(1), "payload.signingPolicy.staff.groupId", 128),
      rosterVersion: readText(map.get(2), "payload.signingPolicy.staff.rosterVersion", 128),
    };
  }
  if (mode === "threshold") {
    exactKeys(map, [0,1,2,3], [0,1,2,3], "payload.signingPolicy.staff");
    return {
      mode: "threshold",
      groupId: readText(map.get(1), "payload.signingPolicy.staff.groupId", 128),
      rosterVersion: readText(map.get(2), "payload.signingPolicy.staff.rosterVersion", 128),
      requiredCount: readPositiveInteger(map.get(3), "payload.signingPolicy.staff.requiredCount"),
    };
  }
  invalid("payload.signingPolicy.staff.mode", "Unknown staff policy mode.", MAJIK_TICKET_ERROR.INVALID_POLICY);
}

function signingPolicyToCbor(policy: TicketSigningPolicy): CborMap {
  return asMap([
    [0, policy.authoritySignerId],
    [1, policy.issuerSignerId],
    [2, policy.authorityKeyId],
    [3, policy.issuerKeyId],
    [4, policy.roster.version],
    [5, digestToCbor(policy.roster.digest, "signingPolicy.roster.digest")],
    [6, algorithmsToCbor(policy.requiredAlgorithms, "signingPolicy.requiredAlgorithms")],
    [7, staffToCbor(policy.staff)],
  ]);
}

function signingPolicyFromCbor(value: unknown): TicketSigningPolicy {
  const map = requireMap(value, "payload.signingPolicy");
  exactKeys(map, [0,1,2,3,4,5,6,7], [0,1,2,3,4,5,6,7], "payload.signingPolicy");
  const algorithms = readSortedTextArray(
    map.get(6),
    "payload.signingPolicy.requiredAlgorithms",
    8,
  ) as KeyId[];
  return {
    authoritySignerId: parseSignerId(readText(map.get(0), "payload.signingPolicy.authoritySignerId", 256)),
    issuerSignerId: parseSignerId(readText(map.get(1), "payload.signingPolicy.issuerSignerId", 256)),
    authorityKeyId: parseAuthorityKeyId(readText(map.get(2), "payload.signingPolicy.authorityKeyId", 256)),
    issuerKeyId: parseAuthorityKeyId(readText(map.get(3), "payload.signingPolicy.issuerKeyId", 256)),
    roster: {
      version: readText(map.get(4), "payload.signingPolicy.rosterVersion", 128),
      digest: digestFromCbor(map.get(5), "payload.signingPolicy.rosterDigest"),
    },
    requiredAlgorithms: algorithms,
    staff: staffFromCbor(map.get(7)),
  };
}

function holderToCbor(policy: TicketHolderPolicy): CborMap {
  if (policy.mode === "bearer") return asMap([[0, "bearer"], [1, "none"]]);
  return asMap([
    [0, "bound"],
    [1, policy.acceptance],
    [2, policy.holderRef],
    [3, policy.publicKeyFingerprint],
  ]);
}

function holderFromCbor(value: unknown): TicketHolderPolicy {
  const map = requireMap(value, "payload.holderPolicy");
  const mode = readText(required(map, 0, "payload.holderPolicy.mode"), "payload.holderPolicy.mode", 32);
  const acceptance = readText(required(map, 1, "payload.holderPolicy.acceptance"), "payload.holderPolicy.acceptance", 32);
  if (mode === "bearer") {
    exactKeys(map, [0,1], [0,1], "payload.holderPolicy");
    if (acceptance !== "none") invalid("payload.holderPolicy.acceptance", "Bearer holder policy must use acceptance=none.", MAJIK_TICKET_ERROR.INVALID_POLICY);
    return { mode: "bearer", acceptance: "none" };
  }
  if (mode === "bound") {
    exactKeys(map, [0,1,2,3], [0,1,2,3], "payload.holderPolicy");
    if (acceptance !== "optional" && acceptance !== "required") {
      invalid("payload.holderPolicy.acceptance", "Bound holder acceptance must be optional or required.", MAJIK_TICKET_ERROR.INVALID_POLICY);
    }
    return {
      mode: "bound",
      acceptance,
      holderRef: readText(map.get(2), "payload.holderPolicy.holderRef", 1024),
      publicKeyFingerprint: parseMajikKeyFingerprint(map.get(3), "payload.holderPolicy.publicKeyFingerprint"),
    };
  }
  invalid("payload.holderPolicy.mode", "Unknown holder policy mode.", MAJIK_TICKET_ERROR.INVALID_POLICY);
}

function profileToCbor(profile: TicketProfileDescriptor): CborMap {
  return asMap([[0, profile.id], [1, profile.version], [2, profile.critical ?? true]]);
}

function profileFromCbor(value: unknown, field: string): TicketProfileDescriptor {
  const map = requireMap(value, field);
  exactKeys(map, [0,1,2], [0,1,2], field);
  return {
    id: readText(map.get(0), field + ".id", 256) as TicketProfileId,
    version: readPositiveInteger(map.get(1), field + ".version"),
    critical: readBoolean(map.get(2), field + ".critical"),
  };
}

function validityToCbor(validity: TicketValidity): CborMap {
  assertV1Timestamp(validity.issuedAt, "validity.issuedAt");
  assertV1Timestamp(validity.expiresAt, "validity.expiresAt");
  if (validity.notBefore !== undefined) assertV1Timestamp(validity.notBefore, "validity.notBefore");
  return asMap([
    [0, validity.issuedAt],
    ...(validity.notBefore !== undefined ? [[1, validity.notBefore] as const] : []),
    [2, validity.expiresAt],
  ]);
}

function validityFromCbor(value: unknown): TicketValidity {
  const map = requireMap(value, "payload.validity");
  exactKeys(map, [0,1,2], [0,2], "payload.validity");
  return {
    issuedAt: readCanonicalV1Timestamp(map.get(0), "payload.validity.issuedAt"),
    ...(optional(map, 1) !== undefined
      ? { notBefore: readCanonicalV1Timestamp(map.get(1), "payload.validity.notBefore") }
      : {}),
    expiresAt: readCanonicalV1Timestamp(map.get(2), "payload.validity.expiresAt"),
  };
}

function usageToCbor(policy: TicketUsagePolicy): CborMap {
  if (policy.mode === "limited") return asMap([[0, "limited"], [1, policy.maxRedemptions]]);
  return asMap([[0, policy.mode]]);
}

function usageFromCbor(value: unknown): TicketUsagePolicy {
  const map = requireMap(value, "payload.usage");
  const mode = readText(required(map, 0, "payload.usage.mode"), "payload.usage.mode", 32);
  if (mode === "single" || mode === "unlimited") {
    exactKeys(map, [0], [0], "payload.usage");
    return { mode };
  }
  if (mode === "limited") {
    exactKeys(map, [0,1], [0,1], "payload.usage");
    return { mode, maxRedemptions: readPositiveInteger(map.get(1), "payload.usage.maxRedemptions") };
  }
  invalid("payload.usage.mode", "Unknown ticket usage mode.", MAJIK_TICKET_ERROR.INVALID_POLICY);
}

function transferToCbor(policy: TicketDocumentData["transferPolicy"]): CborMap {
  if (policy.mode === "non-transferable") return asMap([[0, "non-transferable"]]);
  return asMap([
    [0, "transferable"],
    [1, policy.requiresHolderAcceptance],
    ...(policy.maxTransfers !== undefined ? [[2, policy.maxTransfers] as const] : []),
  ]);
}

function transferFromCbor(value: unknown): TicketDocumentData["transferPolicy"] {
  const map = requireMap(value, "payload.transferPolicy");
  const mode = readText(required(map, 0, "payload.transferPolicy.mode"), "payload.transferPolicy.mode", 32);
  if (mode === "non-transferable") {
    exactKeys(map, [0], [0], "payload.transferPolicy");
    return { mode };
  }
  if (mode === "transferable") {
    exactKeys(map, [0,1,2], [0,1], "payload.transferPolicy");
    return {
      mode,
      requiresHolderAcceptance: readBoolean(map.get(1), "payload.transferPolicy.requiresHolderAcceptance"),
      ...(optional(map, 2) !== undefined ? { maxTransfers: readPositiveInteger(map.get(2), "payload.transferPolicy.maxTransfers") } : {}),
    };
  }
  invalid("payload.transferPolicy.mode", "Unknown transfer policy mode.", MAJIK_TICKET_ERROR.INVALID_POLICY);
}

function extensionsToCbor(extensions: readonly TicketExtension[]): readonly DeterministicCborValue[] {
  const sorted = [...extensions].sort((left, right) =>
    compareUtf8(left.namespace, right.namespace) || compareUtf8(left.name, right.name),
  );
  return sorted.map((extension, index) => {
    const version = extension.version ?? 1;
    return asMap([
      [0, extension.namespace],
      [1, extension.name],
      [2, extension.critical],
      ...(version === 1 ? [] : [[3, version] as const]),
      [version === 1 ? 3 : 4, jsonToCbor(extension.value, "extensions[" + index + "].value")],
    ]);
  });
}

function extensionsFromCbor(value: unknown): readonly TicketExtension[] {
  const entries = requireArray(value, "payload.extensions");
  if (entries.length > 64) {
    invalid("payload.extensions", "Ticket extensions exceed the V1 maximum of 64.", MAJIK_TICKET_ERROR.INPUT_LIMIT_EXCEEDED);
  }
  const result = entries.map((entry, index) => {
    const field = "payload.extensions[" + index + "]";
    const map = requireMap(entry, field);
    const versioned = map.has(4);
    exactKeys(map, versioned ? [0,1,2,3,4] : [0,1,2,3], versioned ? [0,1,2,3,4] : [0,1,2,3], field);
    const version = versioned ? readPositiveInteger(map.get(3), field + ".version") : 1;
    if (versioned && version === 1) {
      invalid(field + ".version", "Extension version 1 MUST use the legacy V1 four-field representation.", MAJIK_TICKET_ERROR.INVALID_POLICY);
    }
    return {
      namespace: readText(map.get(0), field + ".namespace", 128),
      name: readText(map.get(1), field + ".name", 128),
      critical: readBoolean(map.get(2), field + ".critical"),
      version,
      value: cborToJson(map.get(versioned ? 4 : 3)!, field + ".value") as TicketExtension["value"],
    };
  });
  for (let index = 1; index < result.length; index += 1) {
    const previous = result[index - 1]!;
    const current = result[index]!;
    const order = compareUtf8(previous.namespace, current.namespace) ||
      compareUtf8(previous.name, current.name);
    if (order >= 0) {
      invalid("payload.extensions", "Extensions must be unique and sorted by namespace then name.", MAJIK_TICKET_ERROR.INVALID_CBOR);
    }
  }
  return result;
}

function authorityContextToCbor(reference: AuthorityContextReference): CborMap {
  return asMap([
    [0, reference.authorityId],
    [1, profileToCbor(reference.profile)],
    [2, reference.revision],
    ...(reference.digest !== undefined ? [[3, digestToCbor(reference.digest, "authorityContext.digest")] as const] : []),
  ]);
}

function authorityContextFromCbor(value: unknown): AuthorityContextReference {
  const map = requireMap(value, "payload.authorityContext");
  exactKeys(map, [0,1,2,3], [0,1,2], "payload.authorityContext");
  const digest = optional(map, 3);
  return {
    authorityId: parseAuthorityId(readText(map.get(0), "payload.authorityContext.authorityId", 256)),
    profile: profileFromCbor(map.get(1), "payload.authorityContext.profile"),
    revision: readPositiveInteger(map.get(2), "payload.authorityContext.revision"),
    ...(digest !== undefined ? { digest: digestFromCbor(digest, "payload.authorityContext.digest") } : {}),
  };
}

function supersedesToCbor(reference: NonNullable<TicketDocumentData["supersedes"]>): CborMap {
  return asMap([
    [0, uuidToBytes(reference.ticketId, "supersedes.ticketId")],
    [1, digestToCbor(reference.documentDigest, "supersedes.documentDigest")],
    ...(reference.reason !== undefined ? [[2, reference.reason] as const] : []),
  ]);
}

function supersedesFromCbor(value: unknown): NonNullable<TicketDocumentData["supersedes"]> {
  const map = requireMap(value, "payload.supersedes");
  exactKeys(map, [0,1,2], [0,1], "payload.supersedes");
  return {
    ticketId: parseTicketId(uuidFromBytes(map.get(0), "payload.supersedes.ticketId")),
    documentDigest: digestFromCbor(map.get(1), "payload.supersedes.documentDigest"),
    ...(optional(map, 2) !== undefined ? { reason: readText(map.get(2), "payload.supersedes.reason", 512) } : {}),
  };
}

function payloadToCbor(data: TicketDocumentData): CborMap {
  const profile = { ...data.profile, critical: data.profile.critical ?? true };
  return asMap([
    [0, PAYLOAD_SCHEMA],
    [1, PAYLOAD_SCHEMA_VERSION],
    [2, uuidToBytes(data.ticketId, "ticketId")],
    [3, data.authorityId],
    [4, data.issuerId],
    [5, profileToCbor(profile)],
    [6, validityToCbor(data.validity)],
    [7, usageToCbor(data.usage)],
    [8, signingPolicyToCbor(data.signingPolicy)],
    [9, holderToCbor(data.holderPolicy)],
    [10, profileDataToCbor(profile, data.profileData)],
    [11, extensionsToCbor(data.extensions)],
    [12, transferToCbor(data.transferPolicy)],
    ...(data.authorityContext !== undefined ? [[13, authorityContextToCbor(data.authorityContext)] as const] : []),
    ...(data.supersedes !== undefined ? [[14, supersedesToCbor(data.supersedes)] as const] : []),
  ]);
}

function payloadFromCbor(value: unknown): Omit<TicketDocumentData, "proofs" | "metadata"> {
  const map = requireMap(value, "payload");
  exactKeys(map, Array.from({length: 15}, (_, index) => index), [0,1,2,3,4,5,6,7,8,9,10,11,12], "payload");
  if (required(map, 0, "payload.schema") !== PAYLOAD_SCHEMA) invalid("payload.schema", "Unsupported ticket payload schema.", MAJIK_TICKET_ERROR.INVALID_CBOR);
  if (required(map, 1, "payload.schemaVersion") !== PAYLOAD_SCHEMA_VERSION) invalid("payload.schemaVersion", "Unsupported ticket payload schema version.", MAJIK_TICKET_ERROR.UNSUPPORTED_PROTOCOL_VERSION);

  const profile = profileFromCbor(map.get(5), "payload.profile");
  const authorityContextValue = optional(map, 13);
  const supersedesValue = optional(map, 14);
  return {
    format: FORMAT,
    protocolVersion: PROTOCOL_VERSION,
    ticketId: parseTicketId(uuidFromBytes(map.get(2), "payload.ticketId")),
    authorityId: parseAuthorityId(readText(map.get(3), "payload.authorityId", 256)),
    issuerId: parseIssuerId(readText(map.get(4), "payload.issuerId", 256)),
    profile,
    profileData: profileDataFromCbor(profile, map.get(10)) as TicketDocumentData["profileData"],
    validity: validityFromCbor(map.get(6)),
    usage: usageFromCbor(map.get(7)),
    signingPolicy: signingPolicyFromCbor(map.get(8)),
    holderPolicy: holderFromCbor(map.get(9)),
    extensions: extensionsFromCbor(map.get(11)),
    transferPolicy: transferFromCbor(map.get(12)),
    ...(authorityContextValue !== undefined ? { authorityContext: authorityContextFromCbor(authorityContextValue) } : {}),
    ...(supersedesValue !== undefined ? { supersedes: supersedesFromCbor(supersedesValue) } : {}),
  };
}

function artifactBytes(
  artifact: OpaqueSignatureArtifact,
  kind: "envelope" | "record",
  field: string,
): { bytes: Uint8Array; value: MajikSignatureEnvelopeV2 | MajikSignatureRecordV2 } {
  if (artifact.provider !== "@majikah/majik-signature" || artifact.version !== 2) {
    invalid(field, field + " must be a Majik Signature V2 artifact.", MAJIK_TICKET_ERROR.INVALID_CBOR);
  }
  if (kind === "envelope") {
    if (artifact.value instanceof MajikSignatureEnvelopeV2) {
      const bytes = artifact.value.toCBOR();
      if (bytes.byteLength > MAX_ENVELOPE_BYTES) invalid(field, field + " exceeds the 2 MiB envelope limit.", MAJIK_TICKET_ERROR.INPUT_LIMIT_EXCEEDED);
      return { bytes, value: artifact.value };
    }
    if (artifact.value instanceof Uint8Array) {
      const bytes = Uint8Array.from(artifact.value);
      if (bytes.byteLength > MAX_ENVELOPE_BYTES) invalid(field, field + " exceeds the 2 MiB envelope limit.", MAJIK_TICKET_ERROR.INPUT_LIMIT_EXCEEDED);
      return { bytes, value: MajikSignatureEnvelopeV2.fromCBOR(bytes) };
    }
    invalid(field, field + ".value must be a MajikSignatureEnvelopeV2 instance or its CBOR bytes.");
  }
  if (artifact.value instanceof MajikSignatureRecordV2) {
    const bytes = artifact.value.toCBOR();
    if (bytes.byteLength > MAX_ATTESTATION_BYTES) invalid(field, field + " exceeds the 256 KiB attestation limit.", MAJIK_TICKET_ERROR.INPUT_LIMIT_EXCEEDED);
    return { bytes, value: artifact.value };
  }
  if (artifact.value instanceof Uint8Array) {
    const bytes = Uint8Array.from(artifact.value);
    if (bytes.byteLength > MAX_ATTESTATION_BYTES) invalid(field, field + " exceeds the 256 KiB attestation limit.", MAJIK_TICKET_ERROR.INPUT_LIMIT_EXCEEDED);
    return { bytes, value: MajikSignatureRecordV2.fromCBOR(bytes) };
  }
  invalid(field, field + ".value must be a MajikSignatureRecordV2 instance or its CBOR bytes.");
}

function bytesEqual(left: Uint8Array, right: Uint8Array): boolean {
  if (left.byteLength !== right.byteLength) return false;
  let difference = 0;
  for (let index = 0; index < left.byteLength; index += 1) difference |= left[index]! ^ right[index]!;
  return difference === 0;
}

function algorithmsToCbor(
  algorithms: readonly KeyId[],
  field: string,
): readonly DeterministicCborValue[] {
  if (algorithms.length === 0 || algorithms.length > 8) {
    invalid(field, field + " must contain between 1 and 8 required algorithms.", MAJIK_TICKET_ERROR.INPUT_LIMIT_EXCEEDED);
  }
  const sorted = [...algorithms].sort(compareUtf8);
  for (let index = 1; index < sorted.length; index += 1) {
    if (sorted[index - 1] === sorted[index]) {
      invalid(field, field + " must not contain duplicate algorithms.", MAJIK_TICKET_ERROR.INVALID_POLICY);
    }
  }
  return sorted;
}

function signerProofsToCbor(proofs: readonly TicketSignerProofReference[]): readonly DeterministicCborValue[] {
  return proofs.map(proof => asMap([
    [0, proof.signerId],
    [1, proof.keyId],
    [2, proof.keyFingerprint],
    [3, proof.role],
    [4, proof.purpose],
    [5, algorithmsToCbor(proof.algorithms, "proofs.signerProofs.algorithms")],
  ]));
}

function signerProofsFromCbor(value: unknown): readonly TicketSignerProofReference[] {
  const entries = requireArray(value, "proofs.signerProofs");
  if (entries.length > 128) {
    invalid("proofs.signerProofs", "Signer-proof references exceed the V1 maximum of 128.", MAJIK_TICKET_ERROR.INPUT_LIMIT_EXCEEDED);
  }
  return entries.map((entry, index) => {
    const field = "proofs.signerProofs[" + index + "]";
    const map = requireMap(entry, field);
    exactKeys(map, [0,1,2,3,4,5], [0,1,2,3,4,5], field);
    const role = readText(map.get(3), field + ".role", 32);
    const purpose = readText(map.get(4), field + ".purpose", 64);
    const supportedRoles: readonly TicketSignerRole[] = ["authority", "issuer", "staff", "holder"];
    const supportedPurposes: readonly TicketSignerProofReference["purpose"][] = [
      "ticket-authority",
      "ticket-issuer",
      "staff-cosign",
      "holder-acceptance",
    ];
    if (!supportedRoles.includes(role as TicketSignerRole)) {
      invalid(field + ".role", "Unsupported signer-proof role.", MAJIK_TICKET_ERROR.INVALID_CBOR);
    }
    if (!supportedPurposes.includes(purpose as TicketSignerProofReference["purpose"])) {
      invalid(field + ".purpose", "Unsupported signer-proof purpose.", MAJIK_TICKET_ERROR.INVALID_CBOR);
    }
    return {
      signerId: parseSignerId(readText(map.get(0), field + ".signerId", 256)),
      keyId: parseAuthorityKeyId(readText(map.get(1), field + ".keyId", 256)),
      keyFingerprint: parseMajikKeyFingerprint(map.get(2), field + ".keyFingerprint"),
      role: role as TicketSignerRole,
      purpose: purpose as TicketSignerProofReference["purpose"],
      algorithms: readSortedTextArray(map.get(5), field + ".algorithms", 8) as KeyId[],
    };
  });
}

const PURPOSE_BY_ROLE: Readonly<Record<TicketSignerRole, TicketSignerProofReference["purpose"]>> = Object.freeze({
  authority: "ticket-authority",
  issuer: "ticket-issuer",
  staff: "staff-cosign",
  holder: "holder-acceptance",
});

function recordsMatchReferences(
  envelope: MajikSignatureEnvelopeV2,
  references: readonly TicketSignerProofReference[],
  expiresAt?: string,
): void {
  if (envelope.signatures.length !== references.length) {
    invalid("proofs.signerProofs", "Signer-proof references must correspond one-to-one with envelope records.", MAJIK_TICKET_ERROR.SIGNER_POLICY_NOT_SATISFIED);
  }
  const records = new Map(envelope.signatures.map(record => [record.signerId, record]));
  const seen = new Set<string>();
  for (const reference of references) {
    if (seen.has(reference.keyFingerprint)) {
      invalid("proofs.signerProofs", "A MajikKey fingerprint is referenced more than once.", MAJIK_TICKET_ERROR.SIGNER_POLICY_NOT_SATISFIED);
    }
    seen.add(reference.keyFingerprint);
    const record = records.get(reference.keyFingerprint);
    if (!record) {
      invalid("proofs.signerProofs", "No envelope record matches the referenced MajikKey fingerprint.", MAJIK_TICKET_ERROR.SIGNER_POLICY_NOT_SATISFIED);
    }
    if (
      PURPOSE_BY_ROLE[reference.role] !== reference.purpose ||
      record.contentType !== majikTicketSignatureContentType(reference.purpose)
    ) {
      invalid("proofs.signerProofs", "A signature record cannot be reinterpreted under a different signer role or purpose.", MAJIK_TICKET_ERROR.INVALID_SIGNATURE);
    }
    if (expiresAt !== undefined && record.validUntil !== expiresAt) {
      invalid("proofs.signerProofs", "Every required V1 signature must remain cryptographically valid through the exact ticket expiry.", MAJIK_TICKET_ERROR.INVALID_SIGNATURE);
    }
    const expected = [...reference.algorithms].sort(compareUtf8);
    const actual = [...record.algorithms].sort(compareUtf8);
    if (expected.length !== actual.length || expected.some((item, index) => item !== actual[index])) {
      invalid("proofs.signerProofs", "Signer reference algorithms do not match the corresponding Majik Signature V2 record.", MAJIK_TICKET_ERROR.ALGORITHM_POLICY_MISMATCH);
    }
  }
}

function sealProjectionMatches(projection: unknown, envelope: MajikSignatureEnvelopeV2): boolean {
  const seal = envelope.seal;
  if (!seal || !isPlainRecord(projection)) return false;
  return projection.timestamp === seal.timestamp &&
    projection.sealedBy === seal.sealedBy &&
    projection.payloadVersion === seal.payloadVersion &&
    projection.hash instanceof MajikHash &&
    projection.hash.equals(seal.hash);
}

function validateProofPolicyBinding(
  proofs: TicketProofBundle,
  signingPolicy?: TicketSigningPolicy,
  holderPolicy?: TicketHolderPolicy,
): void {
  if (!signingPolicy) return;
  const references = proofs.signerProofs;
  const authority = references.filter((entry) => entry.role === "authority");
  const issuer = references.filter((entry) => entry.role === "issuer");
  if (
    authority.length !== 1 ||
    authority[0]!.signerId !== signingPolicy.authoritySignerId ||
    authority[0]!.keyId !== signingPolicy.authorityKeyId ||
    authority[0]!.purpose !== "ticket-authority"
  ) {
    invalid("proofs.signerProofs", "Exactly one mandatory authority proof must match the frozen authority signer and key IDs.", MAJIK_TICKET_ERROR.MISSING_REQUIRED_SIGNATURE);
  }
  if (
    issuer.length !== 1 ||
    issuer[0]!.signerId !== signingPolicy.issuerSignerId ||
    issuer[0]!.keyId !== signingPolicy.issuerKeyId ||
    issuer[0]!.purpose !== "ticket-issuer"
  ) {
    invalid("proofs.signerProofs", "Exactly one distinct mandatory issuer proof must match the frozen issuer signer and key IDs.", MAJIK_TICKET_ERROR.MISSING_REQUIRED_SIGNATURE);
  }
  if (
    authority[0]!.signerId === issuer[0]!.signerId ||
    authority[0]!.keyId === issuer[0]!.keyId ||
    authority[0]!.keyFingerprint === issuer[0]!.keyFingerprint
  ) {
    invalid("proofs.signerProofs", "Authority and issuer proofs must use distinct signer identities and keys.", MAJIK_TICKET_ERROR.SIGNER_POLICY_NOT_SATISFIED);
  }
  const signerIds = new Set<string>();
  const keyIds = new Set<string>();
  const fingerprints = new Set<string>();
  for (const entry of references) {
    if (
      signerIds.has(entry.signerId) ||
      keyIds.has(entry.keyId) ||
      fingerprints.has(entry.keyFingerprint)
    ) {
      invalid("proofs.signerProofs", "A signer identity, key ID, or MajikKey fingerprint cannot satisfy multiple proof roles.", MAJIK_TICKET_ERROR.SIGNER_POLICY_NOT_SATISFIED);
    }
    signerIds.add(entry.signerId);
    keyIds.add(entry.keyId);
    fingerprints.add(entry.keyFingerprint);
    const actual = [...entry.algorithms].sort(compareUtf8);
    const required = [...signingPolicy.requiredAlgorithms].sort(compareUtf8);
    if (actual.length !== required.length || actual.some((algorithm, index) => algorithm !== required[index])) {
      invalid("proofs.signerProofs", "Every signer proof must contain the exact algorithm set frozen in the ticket policy.", MAJIK_TICKET_ERROR.ALGORITHM_POLICY_MISMATCH);
    }
  }
  if (signingPolicy.staff.mode === "explicit") {
    const staffIds = references.filter((entry) => entry.role === "staff").map((entry) => entry.signerId);
    const expected = [...signingPolicy.staff.requiredSignerIds].sort(compareUtf8);
    const actual = staffIds.sort(compareUtf8);
    if (actual.length !== expected.length || actual.some((id, index) => id !== expected[index])) {
      invalid("proofs.signerProofs", "Explicit staff policy requires exactly its configured signer identities.", MAJIK_TICKET_ERROR.MISSING_REQUIRED_SIGNATURE);
    }
  }
  const holders = references.filter((entry) => entry.role === "holder");
  if (holderPolicy?.mode === "bearer" && holders.length !== 0) {
    invalid("proofs.signerProofs", "Bearer tickets cannot contain holder-acceptance signatures.", MAJIK_TICKET_ERROR.SIGNER_POLICY_NOT_SATISFIED);
  }
  if (holderPolicy?.mode === "bound") {
    if (holders.length > 1 || (holderPolicy.acceptance === "required" && holders.length !== 1)) {
      invalid("proofs.signerProofs", "Bound-holder acceptance must follow the ticket's optional/required policy.", MAJIK_TICKET_ERROR.MISSING_REQUIRED_SIGNATURE);
    }
  }
  if (proofs.holderAcceptance) {
    const holder = holders[0];
    if (!holder) {
      invalid("proofs.holderAcceptance", "Holder-acceptance artifact cannot exist without a holder proof reference.", MAJIK_TICKET_ERROR.SIGNER_POLICY_NOT_SATISFIED);
    }
  }
  const attestationSigner = proofs.finalizationAttestationSigner;
  if (
    attestationSigner.signerId !== authority[0]!.signerId ||
    attestationSigner.keyId !== authority[0]!.keyId ||
    attestationSigner.keyFingerprint !== authority[0]!.keyFingerprint ||
    !sameAlgorithmSet(attestationSigner.algorithms, signingPolicy.requiredAlgorithms)
  ) {
    invalid("proofs.finalizationAttestationSigner", "Finalization attestation must be signed by the same authority identity using the exact ticket algorithm set.", MAJIK_TICKET_ERROR.INVALID_FINALIZATION_ATTESTATION);
  }
}

function sameAlgorithmSet(left: readonly string[], right: readonly string[]): boolean {
  const a = [...left].sort(compareUtf8);
  const b = [...right].sort(compareUtf8);
  return a.length === b.length && a.every((value, index) => value === b[index]);
}

function proofsToCbor(
  proofs: TicketProofBundle,
  expiresAt?: string,
  signingPolicy?: TicketSigningPolicy,
  holderPolicy?: TicketHolderPolicy,
): CborMap {
  validateProofPolicyBinding(proofs, signingPolicy, holderPolicy);
  const envelopeArtifact = artifactBytes(proofs.signatureEnvelope, "envelope", "proofs.signatureEnvelope");
  const envelope = envelopeArtifact.value as MajikSignatureEnvelopeV2;
  if (!envelope.seal || !envelope.verifySeal().valid) invalid("proofs.signatureEnvelope", "Finalized MJKTIX tickets require an internally valid Majik Signature V2 envelope seal.", MAJIK_TICKET_ERROR.INVALID_SEAL);
  if (!envelope.verifyPolicyIntegrity().valid) invalid("proofs.signatureEnvelope", "Finalized MJKTIX tickets require an internally valid Majik Signature V2 envelope policy commitment.", MAJIK_TICKET_ERROR.ALGORITHM_POLICY_MISMATCH);
  if (!sealProjectionMatches(proofs.envelopeSeal.value, envelope)) {
    invalid("proofs.envelopeSeal", "The in-memory envelope-seal projection does not match the embedded envelope.", MAJIK_TICKET_ERROR.INVALID_SEAL);
  }
  recordsMatchReferences(envelope, proofs.signerProofs, expiresAt);

  const attestationArtifact = artifactBytes(proofs.finalizationAttestation, "record", "proofs.finalizationAttestation");
  const attestation = attestationArtifact.value as MajikSignatureRecordV2;
  if (attestation.contentType !== majikTicketSignatureContentType("finalization-attestation")) {
    invalid("proofs.finalizationAttestation", "Finalization attestation must retain its dedicated signed purpose marker.", MAJIK_TICKET_ERROR.INVALID_FINALIZATION_ATTESTATION);
  }
  if (expiresAt !== undefined && attestation.validUntil !== expiresAt) {
    invalid("proofs.finalizationAttestation", "Finalization attestation must remain cryptographically valid through ticket expiry.", MAJIK_TICKET_ERROR.INVALID_FINALIZATION_ATTESTATION);
  }
  if (attestation.signerId !== proofs.finalizationAttestationSigner.keyFingerprint) {
    invalid("proofs.finalizationAttestation", "Finalization-attestation record fingerprint does not match its signer reference.", MAJIK_TICKET_ERROR.INVALID_FINALIZATION_ATTESTATION);
  }
  if ([...attestation.algorithms].sort(compareUtf8).join("\0") !== [...proofs.finalizationAttestationSigner.algorithms].sort(compareUtf8).join("\0")) {
    invalid("proofs.finalizationAttestation", "Finalization-attestation algorithms do not match its signer record.", MAJIK_TICKET_ERROR.ALGORITHM_POLICY_MISMATCH);
  }

  const holderReference = proofs.signerProofs.find(reference => reference.role === "holder");
  if (holderReference) {
    if (!proofs.holderAcceptance) {
      invalid("proofs.holderAcceptance", "Holder proof projection is missing.", MAJIK_TICKET_ERROR.MISSING_REQUIRED_SIGNATURE);
    }
    const holderRecord = artifactBytes(proofs.holderAcceptance, "record", "proofs.holderAcceptance").value as MajikSignatureRecordV2;
    const envelopeHolder = envelope.signatures.find(record => record.signerId === holderReference.keyFingerprint);
    if (!envelopeHolder || holderRecord.signerId !== envelopeHolder.signerId || !bytesEqual(holderRecord.toCBOR(), envelopeHolder.toCBOR())) {
      invalid("proofs.holderAcceptance", "Holder-acceptance projection does not match the envelope record.", MAJIK_TICKET_ERROR.SIGNER_POLICY_NOT_SATISFIED);
    }
  }

  return asMap([
    [0, envelopeArtifact.bytes],
    [1, signerProofsToCbor(proofs.signerProofs)],
    [2, attestationArtifact.bytes],
    [3, asMap([
      [0, proofs.finalizationAttestationSigner.signerId],
      [1, proofs.finalizationAttestationSigner.keyId],
      [2, proofs.finalizationAttestationSigner.keyFingerprint],
      [3, algorithmsToCbor(proofs.finalizationAttestationSigner.algorithms, "proofs.finalizationAttestationSigner.algorithms")],
    ])],
  ]);
}

function proofsFromCbor(
  value: unknown,
  expiresAt?: string,
  signingPolicy?: TicketSigningPolicy,
  holderPolicy?: TicketHolderPolicy,
): TicketProofBundle {
  const map = requireMap(value, "proofs");
  exactKeys(map, [0,1,2,3], [0,1,2,3], "proofs");

  const envelopeBytes = required(map, 0, "proofs.signatureEnvelope");
  if (!(envelopeBytes instanceof Uint8Array) || envelopeBytes.byteLength > MAX_ENVELOPE_BYTES) {
    invalid("proofs.signatureEnvelope", "Signature envelope must be a CBOR byte string no larger than 2 MiB.", MAJIK_TICKET_ERROR.INPUT_LIMIT_EXCEEDED);
  }
  const envelopeInput = Uint8Array.from(envelopeBytes as Uint8Array);
  let envelope: MajikSignatureEnvelopeV2;
  try {
    envelope = MajikSignatureEnvelopeV2.fromCBOR(envelopeInput);
  } catch (cause) {
    throw new MajikTicketValidationError("Embedded Majik Signature V2 envelope is malformed.", "proofs.signatureEnvelope", MAJIK_TICKET_ERROR.INVALID_CBOR, cause);
  }
  if (!envelope.seal || !envelope.verifySeal().valid) invalid("proofs.signatureEnvelope", "Finalized MJKTIX tickets require an internally valid envelope seal.", MAJIK_TICKET_ERROR.INVALID_SEAL);
  if (!envelope.verifyPolicyIntegrity().valid) invalid("proofs.signatureEnvelope", "Finalized MJKTIX tickets require a valid envelope policy commitment.", MAJIK_TICKET_ERROR.ALGORITHM_POLICY_MISMATCH);

  const signerProofs = signerProofsFromCbor(map.get(1));
  recordsMatchReferences(envelope, signerProofs, expiresAt);

  const attestationBytes = required(map, 2, "proofs.finalizationAttestation");
  if (!(attestationBytes instanceof Uint8Array) || attestationBytes.byteLength > MAX_ATTESTATION_BYTES) {
    invalid("proofs.finalizationAttestation", "Finalization attestation must be a CBOR byte string no larger than 256 KiB.", MAJIK_TICKET_ERROR.INPUT_LIMIT_EXCEEDED);
  }
  const attestationInput = Uint8Array.from(attestationBytes as Uint8Array);
  let attestation: MajikSignatureRecordV2;
  try {
    attestation = MajikSignatureRecordV2.fromCBOR(attestationInput);
  } catch (cause) {
    throw new MajikTicketValidationError("Embedded finalization attestation is malformed.", "proofs.finalizationAttestation", MAJIK_TICKET_ERROR.INVALID_CBOR, cause);
  }

  if (attestation.contentType !== majikTicketSignatureContentType("finalization-attestation")) {
    invalid("proofs.finalizationAttestation", "Finalization attestation must retain its dedicated signed purpose marker.", MAJIK_TICKET_ERROR.INVALID_FINALIZATION_ATTESTATION);
  }
  if (expiresAt !== undefined && attestation.validUntil !== expiresAt) {
    invalid("proofs.finalizationAttestation", "Finalization attestation must remain cryptographically valid through ticket expiry.", MAJIK_TICKET_ERROR.INVALID_FINALIZATION_ATTESTATION);
  }

  const signerMap = requireMap(map.get(3), "proofs.finalizationAttestationSigner");
  exactKeys(signerMap, [0,1,2,3], [0,1,2,3], "proofs.finalizationAttestationSigner");
  const signer: TicketFinalizationAttestationReference = {
    signerId: parseSignerId(readText(signerMap.get(0), "proofs.finalizationAttestationSigner.signerId", 256)),
    keyId: parseAuthorityKeyId(readText(signerMap.get(1), "proofs.finalizationAttestationSigner.keyId", 256)),
    keyFingerprint: parseMajikKeyFingerprint(signerMap.get(2), "proofs.finalizationAttestationSigner.keyFingerprint"),
    algorithms: readSortedTextArray(
      signerMap.get(3),
      "proofs.finalizationAttestationSigner.algorithms",
      8,
    ) as KeyId[],
  };
  if (
    attestation.signerId !== signer.keyFingerprint ||
    [...attestation.algorithms].sort(compareUtf8).join("\0") !== [...signer.algorithms].sort(compareUtf8).join("\0")
  ) {
    invalid("proofs.finalizationAttestationSigner", "Attestation signer reference does not match its embedded signature record.", MAJIK_TICKET_ERROR.INVALID_FINALIZATION_ATTESTATION);
  }

  const holderReference = signerProofs.find(reference => reference.role === "holder");
  const holderRecord = holderReference
    ? envelope.signatures.find(record => record.signerId === holderReference.keyFingerprint)
    : undefined;

  const bundle: TicketProofBundle = {
    signatureEnvelope: { provider: "@majikah/majik-signature", version: 2, value: envelope },
    envelopeSeal: { provider: "@majikah/majik-signature", version: 2, value: envelope.seal },
    signerProofs,
    ...(holderRecord ? { holderAcceptance: { provider: "@majikah/majik-signature" as const, version: 2, value: holderRecord } } : {}),
    finalizationAttestation: { provider: "@majikah/majik-signature", version: 2, value: attestation },
    finalizationAttestationSigner: signer,
  };
  validateProofPolicyBinding(bundle, signingPolicy, holderPolicy);
  return bundle;
}

/**
 * Validate the V1 proof projections and embedded Majik Signature artifacts.
 * This performs structural/seal consistency checks only; signer authenticity
 * and authority trust remain the responsibility of the verification phase.
 */
export function validateMajikTicketV1ProofBundle(
  proofs: TicketProofBundle,
  expiresAt?: string,
  signingPolicy?: TicketSigningPolicy,
  holderPolicy?: TicketHolderPolicy,
): void {
  proofsToCbor(proofs, expiresAt, signingPolicy, holderPolicy);
}

function outerToCbor(data: TicketDocumentData, includeMetadata: boolean): CborMap {
  if (!data.proofs) {
    invalid("proofs", "Finalized .mjktix serialization requires a complete proof bundle.", MAJIK_TICKET_ERROR.MISSING_REQUIRED_SIGNATURE);
  }
  const metadata = includeMetadata ? metadataToCbor(data.metadata) : undefined;
  return asMap([
    [0, FORMAT],
    [1, PROTOCOL_VERSION],
    [2, CONTAINER_VERSION],
    [3, payloadToCbor(data)],
    [4, proofsToCbor(data.proofs, data.validity.expiresAt, data.signingPolicy, data.holderPolicy)],
    ...(metadata !== undefined ? [[5, metadata] as const] : []),
  ]);
}

function concatBytes(prefix: Uint8Array, payload: Uint8Array): Uint8Array {
  const result = new Uint8Array(prefix.byteLength + payload.byteLength);
  result.set(prefix, 0);
  result.set(payload, prefix.byteLength);
  return result;
}

/** Build the domain-separated V1 canonical payload transcript for signing. */
export function buildCanonicalTicketPayloadBytes(
  data: TicketDocumentData,
  profiles: TicketProfileRegistry = createDefaultTicketProfileRegistry(),
): Uint8Array {
  if (data.protocolVersion !== PROTOCOL_VERSION) invalid("protocolVersion", "The V1 payload builder only accepts MJKTIX protocol version 1.", MAJIK_TICKET_ERROR.UNSUPPORTED_PROTOCOL_VERSION);
  validateTicketDocumentData(data, profiles);
  const payload = encodeDeterministicCbor(payloadToCbor(data));
  return concatBytes(PAYLOAD_DOMAIN, payload);
}

/** Calculate the V1 SHA3-512 canonical payload digest using MajikHash. */
export function buildCanonicalTicketPayloadDigest(
  data: TicketDocumentData,
  profiles: TicketProfileRegistry = createDefaultTicketProfileRegistry(),
): MajikHash {
  return MajikHash.digest(buildCanonicalTicketPayloadBytes(data, profiles), HASH_ALGORITHM_ID.SHA3_512);
}

/** Calculate the V1 full-document digest transcript, excluding display metadata. */
export function buildCanonicalTicketDocumentDigest(
  data: TicketDocumentData,
  profiles: TicketProfileRegistry = createDefaultTicketProfileRegistry(),
): MajikHash {
  if (data.protocolVersion !== PROTOCOL_VERSION) invalid("protocolVersion", "Cannot digest a document with a different protocol version using the V1 handler.", MAJIK_TICKET_ERROR.UNSUPPORTED_PROTOCOL_VERSION);
  validateTicketDocumentData(data, profiles, true);
  const bytes = encodeDeterministicCbor(outerToCbor(data, false));
  return MajikHash.digest(concatBytes(DOCUMENT_DOMAIN, bytes), HASH_ALGORITHM_ID.SHA3_512);
}

/** Serialize a structurally finalized logical ticket to canonical MJKTIX V1 bytes. */
export function serializeMajikTicketV1(
  data: TicketDocumentData,
  profiles: TicketProfileRegistry = createDefaultTicketProfileRegistry(),
): Uint8Array {
  if (data.protocolVersion !== PROTOCOL_VERSION) invalid("protocolVersion", "Cannot serialize a document with a different protocol version using the V1 handler.", MAJIK_TICKET_ERROR.UNSUPPORTED_PROTOCOL_VERSION);
  validateTicketDocumentData(data, profiles, true);
  return encodeDeterministicCbor(outerToCbor(data, true));
}

/** Parse a strict MJKTIX V1 CBOR document into an immutable unverified ticket. */
export function parseMajikTicketV1(
  input: Uint8Array | ArrayBuffer,
  profiles: TicketProfileRegistry = createDefaultTicketProfileRegistry(),
): ReturnType<typeof projectTicketProfile> {
  const root = requireMap(decodeDeterministicCbor(input), "document");
  exactKeys(root, [0,1,2,3,4,5], [0,1,2,3,4], "document");
  if (required(root, 0, "document.format") !== FORMAT) {
    invalid("document.format", "Input is not a MJKTIX document.", MAJIK_TICKET_ERROR.INVALID_CBOR);
  }
  if (required(root, 1, "document.protocolVersion") !== PROTOCOL_VERSION) {
    invalid("document.protocolVersion", "Unsupported MJKTIX protocol version.", MAJIK_TICKET_ERROR.UNSUPPORTED_PROTOCOL_VERSION);
  }
  if (required(root, 2, "document.containerVersion") !== CONTAINER_VERSION) {
    invalid("document.containerVersion", "Unsupported MJKTIX container version.", MAJIK_TICKET_ERROR.UNSUPPORTED_CONTAINER_VERSION);
  }

  const payload = payloadFromCbor(root.get(3));
  const proofs = proofsFromCbor(root.get(4), payload.validity.expiresAt, payload.signingPolicy, payload.holderPolicy);
  const metadataValue = optional(root, 5);
  const data: TicketDocumentData = {
    ...payload,
    proofs,
    ...(metadataValue !== undefined ? { metadata: metadataFromCbor(metadataValue) } : {}),
  };
  const document = new MajikTicketDocument(data, undefined, profiles, true);
  return projectTicketProfile(document, profiles);
}
