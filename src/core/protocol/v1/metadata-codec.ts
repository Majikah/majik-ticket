import { MajikMoney } from "@thezelijah/majik-money";
import { MajikTicketValidationError, MAJIK_TICKET_ERROR } from "../../errors/errors.js";
import type { TicketMetadata, TicketMetadataJSON } from "../../domain/metadata.js";
import {
  encodeDeterministicCbor,
} from "../../cbor/deterministic-cbor.js";
import type { DeterministicCborValue } from "../../cbor/deterministic-cbor.js";
import { isPlainRecord } from "../../validation/common.js";
import { validateTicketMetadata } from "../../validation/metadata.js";

const MAX_METADATA_BYTES = 65_536;
const MONEY_TAG = "MajikMoney";
const BYTES_TAG = "MajikTicketBytes";
const BASE64_ALPHABET = "ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/";

type MetadataMap = Map<string, DeterministicCborValue>;

function invalid(field: string, message: string, cbor = false): never {
  throw new MajikTicketValidationError(
    message,
    field,
    cbor ? MAJIK_TICKET_ERROR.INVALID_CBOR : MAJIK_TICKET_ERROR.INVALID_TICKET,
  );
}

function bytesToBase64(bytes: Uint8Array): string {
  let output = "";
  for (let index = 0; index < bytes.length; index += 3) {
    const a = bytes[index]!;
    const hasB = index + 1 < bytes.length;
    const hasC = index + 2 < bytes.length;
    const b = hasB ? bytes[index + 1]! : 0;
    const c = hasC ? bytes[index + 2]! : 0;
    output += BASE64_ALPHABET[a >> 2]!;
    output += BASE64_ALPHABET[((a & 3) << 4) | (b >> 4)]!;
    output += hasB ? BASE64_ALPHABET[((b & 15) << 2) | (c >> 6)]! : "=";
    output += hasC ? BASE64_ALPHABET[c & 63]! : "=";
  }
  return output;
}

function base64ToBytes(value: string, field: string, cbor = false): Uint8Array {
  if (
    value.length === 0 ||
    value.length > 4 * Math.ceil(MAX_METADATA_BYTES / 3) ||
    value.length % 4 !== 0 ||
    !/^(?:[A-Za-z0-9+/]{4})*(?:[A-Za-z0-9+/]{2}==|[A-Za-z0-9+/]{3}=)?$/.test(value)
  ) invalid(field, field + " must be canonical padded Base64.", cbor);
  const padding = value.endsWith("==") ? 2 : value.endsWith("=") ? 1 : 0;
  const finalSextet = BASE64_ALPHABET.indexOf(value[value.length - (padding === 2 ? 3 : 2)]!);
  if ((padding === 2 && (finalSextet & 0x0f) !== 0) ||
      (padding === 1 && (finalSextet & 0x03) !== 0)) {
    invalid(field, field + " must use canonical Base64 padding bits.", cbor);
  }
  const output = new Uint8Array((value.length / 4) * 3 - padding);
  let offset = 0;
  for (let index = 0; index < value.length; index += 4) {
    const a = BASE64_ALPHABET.indexOf(value[index]!);
    const b = BASE64_ALPHABET.indexOf(value[index + 1]!);
    const c = value[index + 2] === "=" ? 0 : BASE64_ALPHABET.indexOf(value[index + 2]!);
    const d = value[index + 3] === "=" ? 0 : BASE64_ALPHABET.indexOf(value[index + 3]!);
    const combined = (a << 18) | (b << 12) | (c << 6) | d;
    if (offset < output.length) output[offset++] = (combined >>> 16) & 0xff;
    if (offset < output.length) output[offset++] = (combined >>> 8) & 0xff;
    if (offset < output.length) output[offset++] = combined & 0xff;
  }
  return output;
}

function parseMoneyRecord(value: Record<string, unknown>, field: string): MajikMoney {
  if (
    Object.keys(value).some(key => key !== "__type" && key !== "amount" && key !== "currency") ||
    typeof value.amount !== "string" ||
    value.amount.length > 4096 ||
    !/^-?(?:0|[1-9][0-9]*)$/.test(value.amount) ||
    typeof value.currency !== "string" ||
    !/^[A-Z]{3}$/.test(value.currency)
  ) invalid(field, field + " contains an invalid MajikMoney JSON value.");
  try {
    const money = MajikMoney.parseFromJSON({
      __type: MONEY_TAG,
      amount: value.amount,
      currency: value.currency,
    });
    const json = money.toJSON();
    if (json.amount !== value.amount || json.currency !== value.currency) {
      invalid(field, field + " does not preserve exact minor units and currency.");
    }
    return money;
  } catch (cause) {
    if (cause instanceof MajikTicketValidationError) throw cause;
    invalid(field, field + " contains an unsupported currency or amount.");
  }
}

function isByteRecord(value: unknown): value is Record<string, unknown> {
  return isPlainRecord(value) && value.__type === BYTES_TAG;
}

function parseByteRecord(value: Record<string, unknown>, field: string): Uint8Array {
  if (Object.keys(value).some(key => key !== "__type" && key !== "data") || typeof value.data !== "string") {
    invalid(field, field + " contains an invalid tagged byte-string JSON value.");
  }
  return base64ToBytes(value.data, field + ".data");
}

function coordinateToText(value: number, field: string): string {
  if (!Number.isFinite(value) || Math.round(value * 10_000_000) / 10_000_000 !== value) {
    invalid(field, field + " must be exactly representable to seven decimal places.");
  }
  const text = value.toFixed(7).replace(/0+$/, "").replace(/\.$/, "");
  return text === "-0" || text === "" ? "0" : text;
}

function coordinateFromText(value: unknown, field: string, min: number, max: number): number {
  if (typeof value !== "string" || !/^-?(?:0|[1-9][0-9]*)(?:\.[0-9]{1,7})?$/.test(value)) {
    invalid(field, field + " must use a canonical decimal string.", true);
  }
  const number = Number(value);
  if (!Number.isFinite(number) || number < min || number > max ||
      coordinateToText(number, field) !== value) {
    invalid(field, field + " is not a canonical coordinate.", true);
  }
  return number;
}

function isCborMap(value: unknown): value is Map<unknown, unknown> {
  return value instanceof Map;
}

function asStringMap(value: unknown, field: string, cbor = false): Map<string, unknown> {
  if (!isCborMap(value)) invalid(field, field + " must be a CBOR map.", cbor);
  const output = new Map<string, unknown>();
  for (const [key, child] of value.entries()) {
    if (typeof key !== "string" || key === "__proto__" || key === "constructor" || key === "prototype") {
      invalid(field, field + " map keys must be safe text strings.", cbor);
    }
    output.set(key, child);
  }
  return output;
}

function encodeImageCbor(value: unknown, field: string): DeterministicCborValue {
  if (!isPlainRecord(value) || typeof value.type !== "string") {
    invalid(field, field + " must be an explicit event-image object.");
  }
  const output = new Map<string, DeterministicCborValue>();
  output.set("type", value.type);
  if (value.type === "url") {
    if (typeof value.url !== "string") invalid(field + ".url", "Image URL must be text.");
    output.set("url", value.url);
    return output;
  }
  if (value.type !== "binary" && value.type !== "base64") invalid(field + ".type", "Unsupported event image representation.");
  if (typeof value.mediaType !== "string") invalid(field + ".mediaType", "Image media type must be text.");
  output.set("mediaType", value.mediaType);
  const bytes = value.type === "binary"
    ? (value.data instanceof Uint8Array ? Uint8Array.from(value.data) : invalid(field + ".data", "Binary image data must be a Uint8Array."))
    : (typeof value.data === "string" ? base64ToBytes(value.data, field + ".data") : invalid(field + ".data", "Base64 image data must be text."));
  output.set("data", bytes);
  return output;
}

function encodeVenueCbor(value: unknown, field: string, cbor = false): DeterministicCborValue {
  if (value === "online") return value;
  if (!isPlainRecord(value)) invalid(field, field + " must be a plain address object or the literal \"online\".", cbor);
  const output = new Map<string, DeterministicCborValue>();
  for (const [key, child] of Object.entries(value)) {
    if (child === undefined) continue;
    if ((key === "latitude" || key === "longitude") && typeof child === "number") {
      output.set(key, coordinateToText(child, field + "." + key));
    } else {
      output.set(key, encodeNodeCbor(child, field + "." + key, 1, new Set()));
    }
  }
  return output;
}

function encodeNodeCbor(
  value: unknown,
  field: string,
  depth: number,
  ancestors: Set<object>,
): DeterministicCborValue {
  if (depth > 12) invalid(field, field + " exceeds the metadata nesting limit.");
  if (value === null || typeof value === "boolean" || typeof value === "string") return value;
  if (typeof value === "number") {
    if (!Number.isSafeInteger(value)) invalid(field, field + " must use safe integers in V1 metadata.");
    return value;
  }
  if (value instanceof MajikMoney) {
    const json = value.toJSON();
    return new Map<string, DeterministicCborValue>([
      ["__type", MONEY_TAG],
      ["amount", json.amount],
      ["currency", json.currency],
    ]);
  }
  if (value instanceof Uint8Array) return Uint8Array.from(value);
  if (Array.isArray(value)) {
    if (ancestors.has(value)) invalid(field, field + " must not contain cycles.");
    ancestors.add(value);
    const result: DeterministicCborValue[] = [];
    for (let index = 0; index < value.length; index += 1) {
      const descriptor = Object.getOwnPropertyDescriptor(value, String(index));
      if (!descriptor || !("value" in descriptor) || !descriptor.enumerable) {
        invalid(field, field + " must be a dense array of own data properties.");
      }
      result.push(encodeNodeCbor(descriptor.value, field + "[" + index + "]", depth + 1, ancestors));
    }
    ancestors.delete(value);
    return result;
  }
  if (!isPlainRecord(value)) invalid(field, field + " must contain plain metadata values.");
  if (ancestors.has(value)) invalid(field, field + " must not contain cycles.");
  ancestors.add(value);
  const result = new Map<string, DeterministicCborValue>();
  for (const key of Object.keys(value)) {
    if (key === "__proto__" || key === "constructor" || key === "prototype") invalid(field + "." + key, "Disallowed metadata key.");
    const child = value[key];
    if (child === undefined) continue;
    if (depth === 0 && key === "image") result.set(key, encodeImageCbor(child, field + ".image"));
    else if (depth === 0 && key === "venue") result.set(key, encodeVenueCbor(child, field + ".venue"));
    else result.set(key, encodeNodeCbor(child, field + "." + key, depth + 1, ancestors));
  }
  ancestors.delete(value);
  return result;
}

function decodeImageCbor(value: unknown, field: string): unknown {
  const entries = asStringMap(value, field, true);
  const type = entries.get("type");
  if (type === "url") {
    if (entries.size !== 2 || typeof entries.get("url") !== "string") invalid(field, "Malformed URL image CBOR map.", true);
    return { type, url: entries.get("url") };
  }
  if (type !== "binary" && type !== "base64") invalid(field + ".type", "Unsupported event image representation.", true);
  const data = entries.get("data");
  const mediaType = entries.get("mediaType");
  if (entries.size !== 3 || !(data instanceof Uint8Array) || typeof mediaType !== "string") {
    invalid(field, "Malformed embedded image CBOR map.", true);
  }
  return type === "binary"
    ? { type, mediaType, data: Uint8Array.from(data) }
    : { type, mediaType, data: bytesToBase64(data) };
}

function decodeVenueCbor(value: unknown, field: string): unknown {
  if (value === "online") return value;
  const entries = asStringMap(value, field, true);
  const output: Record<string, unknown> = Object.create(null) as Record<string, unknown>;
  for (const [key, child] of entries) {
    if (key === "latitude") output[key] = coordinateFromText(child, field + ".latitude", -90, 90);
    else if (key === "longitude") output[key] = coordinateFromText(child, field + ".longitude", -180, 180);
    else output[key] = decodeNodeCbor(child, field + "." + key, 1);
  }
  return output;
}

function decodeNodeCbor(value: unknown, field: string, depth: number): unknown {
  if (depth > 12) invalid(field, field + " exceeds the metadata nesting limit.", true);
  if (value === null || typeof value === "boolean" || typeof value === "number" || typeof value === "string") return value;
  if (value instanceof Uint8Array) return Uint8Array.from(value);
  if (Array.isArray(value)) return value.map((child, index) => decodeNodeCbor(child, field + "[" + index + "]", depth + 1));
  if (isCborMap(value)) {
    const entries = asStringMap(value, field, true);
    if (entries.get("__type") === MONEY_TAG) {
      return parseMoneyRecord(Object.fromEntries(entries) as Record<string, unknown>, field);
    }
    if (entries.get("__type") === BYTES_TAG) {
      return parseByteRecord(Object.fromEntries(entries) as Record<string, unknown>, field);
    }
    const output: Record<string, unknown> = Object.create(null) as Record<string, unknown>;
    for (const [key, child] of entries) {
      if (depth === 0 && key === "image") output[key] = decodeImageCbor(child, field + ".image");
      else if (depth === 0 && key === "venue") output[key] = decodeVenueCbor(child, field + ".venue");
      else output[key] = decodeNodeCbor(child, field + "." + key, depth + 1);
    }
    return output;
  }
  invalid(field, field + " contains an unsupported CBOR metadata value.", true);
}

function toJsonNode(value: unknown, field: string, depth: number): unknown {
  if (depth > 12) invalid(field, field + " exceeds the metadata nesting limit.");
  if (value === null || typeof value === "boolean" || typeof value === "string" || typeof value === "number") return value;
  if (value instanceof MajikMoney) return value.toJSON();
  if (value instanceof Uint8Array) return { __type: BYTES_TAG, data: bytesToBase64(value) };
  if (Array.isArray(value)) return value.map((child, index) => toJsonNode(child, field + "[" + index + "]", depth + 1));
  if (!isPlainRecord(value)) invalid(field, field + " contains an unsupported metadata value.");
  const output: Record<string, unknown> = Object.create(null) as Record<string, unknown>;
  for (const [key, child] of Object.entries(value)) {
    if (child === undefined) continue;
    if (depth === 0 && key === "image" && isPlainRecord(child) && child.type === "binary" && child.data instanceof Uint8Array) {
      output[key] = {
        type: "base64",
        mediaType: child.mediaType,
        data: bytesToBase64(child.data),
      };
    } else if (depth === 0 && key === "venue" && isPlainRecord(child)) {
      const venue: Record<string, unknown> = Object.create(null) as Record<string, unknown>;
      for (const [venueKey, venueValue] of Object.entries(child)) {
        venue[venueKey] = (venueKey === "latitude" || venueKey === "longitude") && typeof venueValue === "number"
          ? coordinateToText(venueValue, field + ".venue." + venueKey)
          : toJsonNode(venueValue, field + ".venue." + venueKey, depth + 1);
      }
      output[key] = venue;
    } else output[key] = toJsonNode(child, field + "." + key, depth + 1);
  }
  return output;
}

function fromJsonNode(value: unknown, field: string, depth: number): unknown {
  if (depth > 12) invalid(field, field + " exceeds the metadata nesting limit.");
  if (value === null || typeof value === "boolean" || typeof value === "string" || typeof value === "number") return value;
  if (Array.isArray(value)) return value.map((child, index) => fromJsonNode(child, field + "[" + index + "]", depth + 1));
  if (!isPlainRecord(value)) invalid(field, field + " must be a plain JSON-compatible metadata value.");
  if (value.__type === MONEY_TAG) return parseMoneyRecord(value, field);
  if (value.__type === BYTES_TAG) return parseByteRecord(value, field);
  const output: Record<string, unknown> = Object.create(null) as Record<string, unknown>;
  for (const [key, child] of Object.entries(value)) {
    if (depth === 0 && key === "image" && isPlainRecord(child)) {
      if (child.type === "binary") invalid(field + ".image", "JSON inspection images must use the Base64 representation.");
      output[key] = fromJsonNode(child, field + ".image", depth + 1);
    } else if (depth === 0 && key === "venue" && isPlainRecord(child)) {
      const venue: Record<string, unknown> = Object.create(null) as Record<string, unknown>;
      for (const [venueKey, venueValue] of Object.entries(child)) {
        if (venueKey === "latitude") venue[venueKey] = coordinateFromText(venueValue, field + ".venue.latitude", -90, 90);
        else if (venueKey === "longitude") venue[venueKey] = coordinateFromText(venueValue, field + ".venue.longitude", -180, 180);
        else venue[venueKey] = fromJsonNode(venueValue, field + ".venue." + venueKey, depth + 1);
      }
      output[key] = venue;
    } else output[key] = fromJsonNode(child, field + "." + key, depth + 1);
  }
  return output;
}

/** Convert in-memory metadata into the deterministic V1 outer metadata CBOR map. */
export function encodeTicketMetadataCbor(metadata: TicketMetadata | undefined): MetadataMap | undefined {
  if (metadata === undefined) return undefined;
  validateTicketMetadata(metadata);
  const encoded = encodeNodeCbor(metadata, "metadata", 0, new Set());
  if (!(encoded instanceof Map)) invalid("metadata", "metadata must be a text-keyed map.");
  const bytes = encodeDeterministicCbor(encoded);
  if (bytes.byteLength > MAX_METADATA_BYTES) {
    throw new MajikTicketValidationError(
      "Encoded metadata exceeds the 64 KiB V1 limit.",
      "metadata",
      MAJIK_TICKET_ERROR.INPUT_LIMIT_EXCEEDED,
    );
  }
  return encoded as MetadataMap;
}

/** Rehydrate a deterministic V1 metadata map into display-only domain values. */
export function decodeTicketMetadataCbor(value: unknown): TicketMetadata {
  if (!isCborMap(value)) invalid("metadata", "metadata must be a CBOR map.", true);
  if (encodeDeterministicCbor(value as DeterministicCborValue).byteLength > MAX_METADATA_BYTES) {
    throw new MajikTicketValidationError(
      "Encoded metadata exceeds the 64 KiB V1 limit.",
      "metadata",
      MAJIK_TICKET_ERROR.INPUT_LIMIT_EXCEEDED,
    );
  }
  const decoded = decodeNodeCbor(value, "metadata", 0);
  if (!isPlainRecord(decoded)) invalid("metadata", "metadata must be a text-keyed object.", true);
  validateTicketMetadata(decoded);
  return decoded as TicketMetadata;
}

/** Convert in-memory metadata into the portable secondary JSON inspection representation. */
export function serializeTicketMetadataJSON(metadata: TicketMetadata | undefined): TicketMetadataJSON | undefined {
  if (metadata === undefined) return undefined;
  // Validate both semantics and the exact V1 CBOR size before returning JSON.
  encodeTicketMetadataCbor(metadata);
  const output = toJsonNode(metadata, "metadata", 0);
  if (!isPlainRecord(output)) invalid("metadata", "metadata must be a JSON object.");
  return output as TicketMetadataJSON;
}

/** Parse the portable JSON inspection representation into typed domain metadata. */
export function parseTicketMetadataJSON(value: unknown): TicketMetadata {
  if (!isPlainRecord(value)) invalid("metadata", "metadata must be a plain JSON object.");
  const output = fromJsonNode(value, "metadata", 0);
  if (!isPlainRecord(output)) invalid("metadata", "metadata must be a plain object.");
  validateTicketMetadata(output);
  // Also enforce the exact canonical-CBOR metadata budget during JSON parsing.
  encodeTicketMetadataCbor(output as TicketMetadata);
  return output as TicketMetadata;
}
