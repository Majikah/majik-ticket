import { MajikMoney } from "@thezelijah/majik-money";
import { MajikTicketValidationError } from "../errors/errors.js";
import { assertSafePublicJsonKey, isPlainRecord } from "./common.js";
import type {
  SupportedEventImageMediaType,
  TicketMetadata,
} from "../domain/metadata.js";

const MAX_METADATA_ENTRIES = 64;
const MAX_METADATA_COLLECTION_ENTRIES = 256;
const MAX_METADATA_DEPTH = 12;
const MAX_METADATA_TEXT = 4096;
const MAX_METADATA_BYTES = 65_536;

const EVENT_RESERVED_KEYS = new Set([
  "name", "startsAt", "endsAt", "timeZone", "color", "price", "venue",
  "image", "displayReference", "websiteUrl", "metadataRefreshUrl",
  "description", "organizer",
]);

const IMAGE_MEDIA_TYPES = new Set<SupportedEventImageMediaType>([
  "image/jpeg", "image/png", "image/webp", "image/avif",
]);
const RESERVED_METADATA_VALUE_TAGS = new Set(["MajikMoney", "MajikTicketBytes"]);

function invalid(field: string, message: string): never {
  throw new MajikTicketValidationError(message, field);
}

function assertBoundedText(value: unknown, field: string, maxLength = MAX_METADATA_TEXT): asserts value is string {
  if (
    typeof value !== "string" ||
    value.length === 0 ||
    value.trim() !== value ||
    value.length > maxLength ||
    /[\u0000-\u0008\u000b\u000c\u000e-\u001f\u007f]/.test(value)
  ) invalid(field, field + " must be a non-empty bounded string.");
  for (let i = 0; i < value.length; i += 1) {
    const unit = value.charCodeAt(i);
    if (unit >= 0xd800 && unit <= 0xdbff) {
      const next = value.charCodeAt(i + 1);
      if (!(next >= 0xdc00 && next <= 0xdfff)) invalid(field, field + " contains an unpaired surrogate.");
      i += 1;
    } else if (unit >= 0xdc00 && unit <= 0xdfff) {
      invalid(field, field + " contains an unpaired surrogate.");
    }
  }
}

function isMoney(value: unknown): value is MajikMoney {
  try {
    return value instanceof MajikMoney;
  } catch {
    return false;
  }
}

function isByteArray(value: unknown): value is Uint8Array {
  try {
    return value instanceof Uint8Array && Object.getPrototypeOf(value) === Uint8Array.prototype;
  } catch {
    return false;
  }
}

function decodeBase64(value: string, field: string): Uint8Array {
  if (
    value.length === 0 ||
    value.length > 4 * Math.ceil(MAX_METADATA_BYTES / 3) ||
    value.length % 4 !== 0 ||
    !/^(?:[A-Za-z0-9+/]{4})*(?:[A-Za-z0-9+/]{2}==|[A-Za-z0-9+/]{3}=)?$/.test(value)
  ) invalid(field, field + " must be canonical padded Base64.");
  const alphabet = "ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/";
  const padding = value.endsWith("==") ? 2 : value.endsWith("=") ? 1 : 0;
  const finalSextet = alphabet.indexOf(value[value.length - (padding === 2 ? 3 : 2)]!);
  if ((padding === 2 && (finalSextet & 0x0f) !== 0) ||
      (padding === 1 && (finalSextet & 0x03) !== 0)) {
    invalid(field, field + " must use canonical Base64 padding bits.");
  }
  const output = new Uint8Array((value.length / 4) * 3 - padding);
  let offset = 0;
  for (let i = 0; i < value.length; i += 4) {
    const a = alphabet.indexOf(value[i]!);
    const b = alphabet.indexOf(value[i + 1]!);
    const c = value[i + 2] === "=" ? 0 : alphabet.indexOf(value[i + 2]!);
    const d = value[i + 3] === "=" ? 0 : alphabet.indexOf(value[i + 3]!);
    const combined = (a << 18) | (b << 12) | (c << 6) | d;
    if (offset < output.length) output[offset++] = (combined >>> 16) & 0xff;
    if (offset < output.length) output[offset++] = (combined >>> 8) & 0xff;
    if (offset < output.length) output[offset++] = combined & 0xff;
  }
  return output;
}

function assertImageSignature(bytes: Uint8Array, mediaType: SupportedEventImageMediaType, field: string): void {
  let valid = false;
  switch (mediaType) {
    case "image/jpeg":
      valid = bytes.length >= 3 && bytes[0] === 0xff && bytes[1] === 0xd8 && bytes[2] === 0xff;
      break;
    case "image/png":
      valid = bytes.length >= 8 &&
        bytes[0] === 0x89 && bytes[1] === 0x50 && bytes[2] === 0x4e && bytes[3] === 0x47 &&
        bytes[4] === 0x0d && bytes[5] === 0x0a && bytes[6] === 0x1a && bytes[7] === 0x0a;
      break;
    case "image/webp":
      valid = bytes.length >= 12 &&
        String.fromCharCode(...bytes.subarray(0, 4)) === "RIFF" &&
        String.fromCharCode(...bytes.subarray(8, 12)) === "WEBP";
      break;
    case "image/avif":
      valid = bytes.length >= 12 &&
        String.fromCharCode(...bytes.subarray(4, 8)) === "ftyp" &&
        (String.fromCharCode(...bytes.subarray(8, 12)) === "avif" ||
          String.fromCharCode(...bytes.subarray(8, 12)) === "avis");
      break;
  }
  if (!valid) invalid(field, field + " bytes do not match the declared raster media type.");
}

function assertHttpUrl(value: unknown, field: string): asserts value is string {
  assertBoundedText(value, field, 2048);
  let parsed: URL;
  try {
    parsed = new URL(value);
  } catch {
    invalid(field, field + " must be an absolute HTTP(S) URL.");
  }
  if (
    (parsed.protocol !== "https:" && parsed.protocol !== "http:") ||
    parsed.username.length > 0 ||
    parsed.password.length > 0
  ) invalid(field, field + " must be an absolute HTTP(S) URL without embedded credentials.");
}

function assertEventTimestamp(value: unknown, field: string): asserts value is string {
  if (typeof value !== "string" || !/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}\.\d{3}Z$/.test(value)) {
    invalid(field, field + " must use UTC ISO 8601 with exactly three millisecond digits and a trailing Z.");
  }
  const milliseconds = Date.parse(value);
  if (!Number.isFinite(milliseconds) || new Date(milliseconds).toISOString() !== value) {
    invalid(field, field + " must be a valid canonical UTC timestamp.");
  }
}

function assertMoney(value: unknown, field: string): asserts value is MajikMoney {
  if (!isMoney(value)) invalid(field, field + " must be a MajikMoney instance.");
  let json: ReturnType<MajikMoney["toJSON"]>;
  try {
    json = value.toJSON();
    if (
      typeof json.amount !== "string" ||
      json.amount.length > MAX_METADATA_TEXT ||
      !/^-?(?:0|[1-9][0-9]*)$/.test(json.amount) ||
      typeof json.currency !== "string" ||
      !/^[A-Z]{3}$/.test(json.currency)
    ) invalid(field, field + " must contain an exact integer minor-unit amount and ISO currency code.");
    const parsed = MajikMoney.parseFromJSON(json);
    const roundTrip = parsed.toJSON();
    if (roundTrip.amount !== json.amount || roundTrip.currency !== json.currency) {
      invalid(field, field + " does not round-trip exactly through MajikMoney JSON.");
    }
  } catch (cause) {
    if (cause instanceof MajikTicketValidationError) throw cause;
    invalid(field, field + " contains an unsupported MajikMoney value.");
  }
}

function assertCoordinate(value: unknown, field: string, min: number, max: number): asserts value is number {
  if (
    typeof value !== "number" ||
    !Number.isFinite(value) ||
    value < min ||
    value > max ||
    Math.round(value * 10_000_000) / 10_000_000 !== value
  ) invalid(field, field + " must be within range and have at most seven decimal places.");
}

function validateVenue(value: unknown, field: string): void {
  if (!isPlainRecord(value)) invalid(field, field + " must be a plain object.");
  const allowed = new Set([
    "name", "street", "area", "city", "state", "postalCode", "country",
    "countryCode", "latitude", "longitude",
  ]);
  for (const key of Object.keys(value)) {
    if (!allowed.has(key)) invalid(field + "." + key, "Unsupported venue field.");
    if (key === "latitude" || key === "longitude") continue;
    assertBoundedText(value[key], field + "." + key, 512);
  }
  if (value.countryCode !== undefined &&
      (typeof value.countryCode !== "string" || !/^[A-Z]{2}$/.test(value.countryCode))) {
    invalid(field + ".countryCode", field + ".countryCode must be an uppercase ISO 3166-1 alpha-2 code.");
  }
  const hasLatitude = value.latitude !== undefined;
  const hasLongitude = value.longitude !== undefined;
  if (hasLatitude !== hasLongitude) invalid(field, "Venue latitude and longitude must be supplied together.");
  if (hasLatitude) {
    assertCoordinate(value.latitude, field + ".latitude", -90, 90);
    assertCoordinate(value.longitude, field + ".longitude", -180, 180);
  }
}

function validateImage(value: unknown, field: string): void {
  if (!isPlainRecord(value)) invalid(field, field + " must be an explicit event-image object.");
  const type = value.type;
  if (type === "url") {
    if (Object.keys(value).some(key => key !== "type" && key !== "url") || !Object.hasOwn(value, "url")) {
      invalid(field, "URL image must contain exactly type and url.");
    }
    assertHttpUrl(value.url, field + ".url");
    return;
  }
  if (type !== "binary" && type !== "base64") invalid(field + ".type", "Unsupported event image representation.");
  if (Object.keys(value).some(key => key !== "type" && key !== "mediaType" && key !== "data") ||
      !Object.hasOwn(value, "mediaType") || !Object.hasOwn(value, "data")) {
    invalid(field, "Embedded image must contain exactly type, mediaType, and data.");
  }
  if (typeof value.mediaType !== "string" || !IMAGE_MEDIA_TYPES.has(value.mediaType as SupportedEventImageMediaType)) {
    invalid(field + ".mediaType", "Unsupported embedded event image media type.");
  }
  const bytes = type === "binary"
    ? (isByteArray(value.data) ? value.data : invalid(field + ".data", "Binary image data must be a Uint8Array."))
    : (typeof value.data === "string" ? decodeBase64(value.data, field + ".data") : invalid(field + ".data", "Base64 image data must be a string."));
  if (bytes.byteLength === 0 || bytes.byteLength > MAX_METADATA_BYTES) {
    invalid(field + ".data", "Embedded event image exceeds the V1 metadata byte limit.");
  }
  assertImageSignature(bytes, value.mediaType as SupportedEventImageMediaType, field + ".data");
}

function validateOrganizer(value: unknown, field: string): void {
  if (!isPlainRecord(value)) invalid(field, field + " must be a plain object.");
  for (const key of Object.keys(value)) {
    if (key !== "name" && key !== "websiteUrl") invalid(field + "." + key, "Unsupported organizer field.");
  }
  assertBoundedText(value.name, field + ".name", 512);
  if (value.websiteUrl !== undefined) assertHttpUrl(value.websiteUrl, field + ".websiteUrl");
}

function validateEventFields(metadata: Record<string, unknown>): void {
  const hasEventIdentity = Object.hasOwn(metadata, "name") || Object.hasOwn(metadata, "startsAt");
  if (hasEventIdentity) {
    assertBoundedText(metadata.name, "metadata.name", 512);
    assertEventTimestamp(metadata.startsAt, "metadata.startsAt");
  }
  if (metadata.endsAt !== undefined) {
    assertEventTimestamp(metadata.endsAt, "metadata.endsAt");
    if (metadata.startsAt !== undefined && Date.parse(metadata.endsAt) <= Date.parse(metadata.startsAt as string)) {
      invalid("metadata.endsAt", "metadata.endsAt must be later than metadata.startsAt.");
    }
  }
  if (metadata.timeZone !== undefined) {
    assertBoundedText(metadata.timeZone, "metadata.timeZone", 128);
    try {
      new Intl.DateTimeFormat("en-US", { timeZone: metadata.timeZone }).format(0);
    } catch {
      invalid("metadata.timeZone", "metadata.timeZone must be a recognized IANA time-zone identifier.");
    }
  }
  if (metadata.color !== undefined &&
      (typeof metadata.color !== "string" || !/^#[0-9A-F]{6}$/.test(metadata.color))) {
    invalid("metadata.color", "metadata.color must be a normalized uppercase #RRGGBB color.");
  }
  if (metadata.price !== undefined) assertMoney(metadata.price, "metadata.price");
  if (metadata.venue !== undefined) validateVenue(metadata.venue, "metadata.venue");
  if (metadata.image !== undefined) validateImage(metadata.image, "metadata.image");
  if (metadata.displayReference !== undefined) assertBoundedText(metadata.displayReference, "metadata.displayReference", 256);
  if (metadata.websiteUrl !== undefined) assertHttpUrl(metadata.websiteUrl, "metadata.websiteUrl");
  if (metadata.metadataRefreshUrl !== undefined) assertHttpUrl(metadata.metadataRefreshUrl, "metadata.metadataRefreshUrl");
  if (metadata.description !== undefined) assertBoundedText(metadata.description, "metadata.description", 4096);
  if (metadata.organizer !== undefined) validateOrganizer(metadata.organizer, "metadata.organizer");
}

function validateGenericValue(
  value: unknown,
  field: string,
  depth: number,
  ancestors: Set<object>,
  allowExtendedValues: boolean,
): void {
  if (depth > MAX_METADATA_DEPTH) invalid(field, field + " exceeds the metadata nesting limit.");
  if (value === null || typeof value === "boolean") return;
  if (typeof value === "string") {
    if (value.length > MAX_METADATA_TEXT) invalid(field, field + " exceeds the metadata text limit.");
    assertWellFormedText(value, field);
    return;
  }
  if (typeof value === "number") {
    if (!Number.isSafeInteger(value)) invalid(field, field + " must use safe integers; floating-point values are not supported in V1 metadata.");
    return;
  }
  if (allowExtendedValues && isMoney(value)) {
    assertMoney(value, field);
    return;
  }
  if (allowExtendedValues && isByteArray(value)) {
    if (value.byteLength > MAX_METADATA_BYTES) invalid(field, field + " exceeds the V1 metadata byte limit.");
    return;
  }
  if (Array.isArray(value)) {
    if (
      value.length > MAX_METADATA_COLLECTION_ENTRIES ||
      Object.getPrototypeOf(value) !== Array.prototype ||
      ancestors.has(value)
    ) {
      invalid(field, field + " must be an ordinary acyclic array.");
    }
    for (const key of Reflect.ownKeys(value)) {
      if (key === "length") continue;
      if (typeof key !== "string" || !/^(0|[1-9][0-9]*)$/.test(key) || Number(key) >= value.length) {
        invalid(field, field + " arrays cannot contain extra or symbol properties.");
      }
      const descriptor = Object.getOwnPropertyDescriptor(value, key);
      if (!descriptor || !("value" in descriptor) || !descriptor.enumerable) {
        invalid(field, field + " arrays must contain only enumerable own data properties.");
      }
    }
    ancestors.add(value);
    for (let i = 0; i < value.length; i += 1) {
      const descriptor = Object.getOwnPropertyDescriptor(value, String(i));
      if (!descriptor || !("value" in descriptor) || !descriptor.enumerable) {
        invalid(field, field + " must be a dense array of own data properties.");
      }
      validateGenericValue(descriptor.value, field + "[" + i + "]", depth + 1, ancestors, allowExtendedValues);
    }
    ancestors.delete(value);
    return;
  }
  if (!isPlainRecord(value)) invalid(field, field + " must contain only plain metadata values.");
  if (Object.keys(value).length > MAX_METADATA_COLLECTION_ENTRIES) {
    invalid(field, field + " exceeds the metadata object-entry limit.");
  }
  if (RESERVED_METADATA_VALUE_TAGS.has(value.__type as string)) {
    invalid(field, field + " uses a reserved metadata serialization tag.");
  }
  if (ancestors.has(value)) invalid(field, field + " must not contain cycles.");
  ancestors.add(value);
  for (const key of Object.keys(value)) {
    assertBoundedText(key, field + " key", 128);
    if (key === "__proto__" || key === "constructor" || key === "prototype") invalid(field + "." + key, "Disallowed metadata key.");
    assertSafePublicJsonKey(key, field + "." + key);
    validateGenericValue(value[key], field + "." + key, depth + 1, ancestors, allowExtendedValues);
  }
  ancestors.delete(value);
}

function assertWellFormedText(value: string, field: string): void {
  for (let i = 0; i < value.length; i += 1) {
    const unit = value.charCodeAt(i);
    if (unit >= 0xd800 && unit <= 0xdbff) {
      const next = value.charCodeAt(i + 1);
      if (!(next >= 0xdc00 && next <= 0xdfff)) invalid(field, field + " contains an unpaired surrogate.");
      i += 1;
    } else if (unit >= 0xdc00 && unit <= 0xdfff) invalid(field, field + " contains an unpaired surrogate.");
  }
}

/**
 * Create a detached metadata snapshot. Plain records and arrays are recursively
 * copied and frozen; Uint8Array and MajikMoney values are re-created so mutable
 * byte buffers supplied by callers are never retained by a document instance.
 *
 * The caller must validate the metadata before snapshotting it.
 */
export function cloneTicketMetadata<T extends TicketMetadata | undefined>(
  metadata: T,
): T {
  if (metadata === undefined) return metadata;

  const clone = (value: unknown): unknown => {
    if (value === null || typeof value !== "object") return value;
    if (isMoney(value)) {
      return Object.freeze(MajikMoney.parseFromJSON(value.toJSON()));
    }
    if (isByteArray(value)) return Uint8Array.from(value);
    if (Array.isArray(value)) {
      return Object.freeze(value.map(item => clone(item)));
    }
    if (isPlainRecord(value)) {
      const output = Object.create(null) as Record<string, unknown>;
      for (const key of Object.keys(value)) {
        Object.defineProperty(output, key, {
          value: clone(value[key]),
          enumerable: true,
          configurable: false,
          writable: false,
        });
      }
      return Object.freeze(output);
    }
    // Validation should have rejected opaque values before snapshotting.
    return value;
  };

  return clone(metadata) as T;
}

/**
 * Validate display-only metadata values and the EventMetadata specialization.
 * This never authenticates metadata or treats it as a ticket claim.
 */
export function validateTicketMetadata(metadata: unknown): asserts metadata is TicketMetadata {
  if (metadata === undefined) return;
  if (!isPlainRecord(metadata)) invalid("metadata", "metadata must be a plain object.");
  const keys = Object.keys(metadata);
  if (keys.length > MAX_METADATA_ENTRIES) invalid("metadata", "metadata contains too many entries.");
  validateEventFields(metadata);
  const ancestors = new Set<object>();
  for (const key of keys) {
    assertBoundedText(key, "metadata key", 128);
    if (key === "__proto__" || key === "constructor" || key === "prototype") invalid("metadata." + key, "Disallowed metadata key.");
    assertSafePublicJsonKey(key, "metadata." + key);
    if (key === "__type") invalid("metadata.__type", "The metadata root cannot use a reserved serialization tag.");
    if (EVENT_RESERVED_KEYS.has(key)) continue;
    validateGenericValue(metadata[key], "metadata." + key, 0, ancestors, !Object.hasOwn(metadata, "name") && !Object.hasOwn(metadata, "startsAt"));
  }
}
