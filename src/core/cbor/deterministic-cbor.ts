import { MAJIK_TICKET_ERROR, MajikTicketError } from "../errors/errors.js";
import { copyBytes } from "../utils/primitives/bytes.js";

/** Map-key types supported by the deterministic CBOR value model. */
export type DeterministicCborMapKey = string | number;

/** Maps stay as Map instances so integer and text keys cannot be conflated. */
export type DeterministicCborValue =
  | null
  | boolean
  | number
  | string
  | Uint8Array
  | readonly DeterministicCborValue[]
  | ReadonlyMap<DeterministicCborMapKey, DeterministicCborValue>;

/** Optional lower limits applied during deterministic CBOR encoding and decoding. */
export interface DeterministicCborLimits {
  readonly maxBytes?: number;
  readonly maxDepth?: number;
  readonly maxItems?: number;
  readonly maxCollectionEntries?: number;
  readonly maxTextBytes?: number;
  readonly maxByteStringBytes?: number;
}

/** Normative MJKTIX V1 limits; applications may lower but never raise them. */
export const MJKTIX_V1_CBOR_HARD_LIMITS = Object.freeze({
  maxBytes: 4_194_304,
  maxDepth: 16,
  maxItems: 16_384,
  maxCollectionEntries: 256,
  maxTextBytes: 16_384,
  // Includes the special envelope byte string; the mapper applies 1 MiB to
  // ordinary byte-string fields and 2 MiB only to the envelope field.
  maxByteStringBytes: 2_097_152,
} satisfies Required<DeterministicCborLimits>);

/** Default parser limits, identical to the normative MJKTIX V1 hard limits. */
export const DEFAULT_DETERMINISTIC_CBOR_LIMITS = MJKTIX_V1_CBOR_HARD_LIMITS;

type ResolvedLimits = Required<DeterministicCborLimits>;
type MapEntry = readonly [DeterministicCborMapKey, DeterministicCborValue];

const MAX_UINT64 = 0xffff_ffff_ffff_ffffn;
const MAX_SAFE_BIGINT = BigInt(Number.MAX_SAFE_INTEGER);
const MAX_SAFE_NEGATIVE_ARGUMENT = MAX_SAFE_BIGINT - 1n;
const utf8Encoder = new TextEncoder();
const allowedLimitNames = new Set([
  "maxBytes", "maxDepth", "maxItems", "maxCollectionEntries",
  "maxTextBytes", "maxByteStringBytes",
]);

function invalidCbor(message: string, field?: string): never {
  throw new MajikTicketError(MAJIK_TICKET_ERROR.INVALID_CBOR, message, { field });
}

function limitExceeded(message: string, field?: string): never {
  throw new MajikTicketError(MAJIK_TICKET_ERROR.INPUT_LIMIT_EXCEEDED, message, { field });
}

function resolveLimits(input: DeterministicCborLimits = {}): ResolvedLimits {
  if (input === null || typeof input !== "object" || Array.isArray(input)) {
    invalidCbor("CBOR limits must be a plain options object.", "limits");
  }

  let prototype: object | null;
  let keys: PropertyKey[];
  try {
    prototype = Object.getPrototypeOf(input);
    keys = Reflect.ownKeys(input);
  } catch {
    invalidCbor("CBOR limits could not be inspected safely.", "limits");
  }
  if (prototype !== Object.prototype && prototype !== null) {
    invalidCbor("CBOR limits must be a plain options object.", "limits");
  }

  const values: Record<string, number> = {};
  for (const key of keys) {
    if (typeof key !== "string" || !allowedLimitNames.has(key)) {
      invalidCbor("CBOR limits contain an unsupported option.", "limits");
    }
    const descriptor = Object.getOwnPropertyDescriptor(input, key);
    if (!descriptor || !("value" in descriptor) || !descriptor.enumerable) {
      invalidCbor("CBOR limits must use enumerable own data properties.", "limits");
    }
    const value: unknown = descriptor.value;
    if (typeof value !== "number" || !Number.isSafeInteger(value) || value < 0) {
      invalidCbor("CBOR limit " + key + " must be a non-negative safe integer.", "limits." + key);
    }
    const hardLimit = MJKTIX_V1_CBOR_HARD_LIMITS[key as keyof ResolvedLimits];
    if (value > hardLimit) {
      invalidCbor("CBOR limit " + key + " cannot exceed the MJKTIX V1 hard limit.", "limits." + key);
    }
    values[key] = value;
  }

  return Object.freeze({
    maxBytes: values.maxBytes ?? MJKTIX_V1_CBOR_HARD_LIMITS.maxBytes,
    maxDepth: values.maxDepth ?? MJKTIX_V1_CBOR_HARD_LIMITS.maxDepth,
    maxItems: values.maxItems ?? MJKTIX_V1_CBOR_HARD_LIMITS.maxItems,
    maxCollectionEntries: values.maxCollectionEntries ?? MJKTIX_V1_CBOR_HARD_LIMITS.maxCollectionEntries,
    maxTextBytes: values.maxTextBytes ?? MJKTIX_V1_CBOR_HARD_LIMITS.maxTextBytes,
    maxByteStringBytes: values.maxByteStringBytes ?? MJKTIX_V1_CBOR_HARD_LIMITS.maxByteStringBytes,
  });
}

function compareBytes(left: Uint8Array, right: Uint8Array): number {
  const sharedLength = Math.min(left.byteLength, right.byteLength);
  for (let index = 0; index < sharedLength; index += 1) {
    const difference = left[index]! - right[index]!;
    if (difference !== 0) return difference < 0 ? -1 : 1;
  }
  if (left.byteLength === right.byteLength) return 0;
  return left.byteLength < right.byteLength ? -1 : 1;
}

function encodeHead(major: number, argument: bigint): Uint8Array {
  if (argument < 0n || argument > MAX_UINT64) invalidCbor("CBOR argument is outside the unsigned 64-bit range.");
  if (argument < 24n) return Uint8Array.of((major << 5) | Number(argument));
  if (argument <= 0xffn) return Uint8Array.of((major << 5) | 24, Number(argument));
  if (argument <= 0xffffn) {
    return Uint8Array.of((major << 5) | 25, Number((argument >> 8n) & 0xffn), Number(argument & 0xffn));
  }
  if (argument <= 0xffff_ffffn) {
    return Uint8Array.of(
      (major << 5) | 26,
      Number((argument >> 24n) & 0xffn),
      Number((argument >> 16n) & 0xffn),
      Number((argument >> 8n) & 0xffn),
      Number(argument & 0xffn),
    );
  }
  const result = new Uint8Array(9);
  result[0] = (major << 5) | 27;
  let remaining = argument;
  for (let index = 8; index >= 1; index -= 1) {
    result[index] = Number(remaining & 0xffn);
    remaining >>= 8n;
  }
  return result;
}

function assertWellFormedUtf16(value: string, field: string): void {
  for (let index = 0; index < value.length; index += 1) {
    const unit = value.charCodeAt(index);
    if (unit >= 0xd800 && unit <= 0xdbff) {
      const next = value.charCodeAt(index + 1);
      if (!(next >= 0xdc00 && next <= 0xdfff)) invalidCbor("Text contains an unpaired high surrogate.", field);
      index += 1;
    } else if (unit >= 0xdc00 && unit <= 0xdfff) {
      invalidCbor("Text contains an unpaired low surrogate.", field);
    }
  }
}

function encodeMapKey(key: unknown, limits: ResolvedLimits): Uint8Array {
  if (typeof key === "number") {
    if (!Number.isSafeInteger(key) || key < 0) invalidCbor("CBOR map integer keys must be non-negative safe integers.");
    return encodeHead(0, BigInt(key));
  }
  if (typeof key === "string") {
    if (key.length > limits.maxTextBytes) limitExceeded("CBOR map key exceeds the configured text-string limit.");
    assertWellFormedUtf16(key, "map key");
    const bytes = utf8Encoder.encode(key);
    if (bytes.byteLength > limits.maxTextBytes) limitExceeded("CBOR map key exceeds the configured text-string limit.");
    const head = encodeHead(3, BigInt(bytes.byteLength));
    const result = new Uint8Array(head.byteLength + bytes.byteLength);
    result.set(head, 0);
    result.set(bytes, head.byteLength);
    return result;
  }
  invalidCbor("CBOR map keys must be text strings or non-negative safe integers.");
}

function readDenseArray(value: readonly unknown[]): readonly unknown[] {
  let prototype: object | null;
  let keys: PropertyKey[];
  try {
    prototype = Object.getPrototypeOf(value);
    keys = Reflect.ownKeys(value);
  } catch {
    invalidCbor("CBOR arrays could not be inspected safely.");
  }
  if (prototype !== Array.prototype) invalidCbor("CBOR arrays must be ordinary arrays.");
  const length = value.length;
  for (const key of keys) {
    if (key === "length") continue;
    if (typeof key !== "string" || !/^(0|[1-9][0-9]*)$/.test(key) || Number(key) >= length) {
      invalidCbor("CBOR arrays must not contain extra or symbol properties.");
    }
    const descriptor = Object.getOwnPropertyDescriptor(value, key);
    if (!descriptor || !("value" in descriptor) || !descriptor.enumerable) {
      invalidCbor("CBOR arrays must contain only enumerable data elements.");
    }
  }
  const result: unknown[] = [];
  for (let index = 0; index < length; index += 1) {
    const descriptor = Object.getOwnPropertyDescriptor(value, String(index));
    if (!descriptor || !("value" in descriptor) || !descriptor.enumerable) {
      invalidCbor("CBOR arrays must be dense and must not contain accessors.");
    }
    result.push(descriptor.value);
  }
  return result;
}

interface EncodedEntry {
  readonly keyBytes: Uint8Array;
  readonly value: DeterministicCborValue;
}

class CborEncoder {
  private readonly chunks: Uint8Array[] = [];
  private totalBytes = 0;
  private items = 0;

  constructor(private readonly limits: ResolvedLimits) {}

  encode(value: DeterministicCborValue): Uint8Array {
    this.writeValue(value, 0);
    const output = new Uint8Array(this.totalBytes);
    let offset = 0;
    for (const chunk of this.chunks) {
      output.set(chunk, offset);
      offset += chunk.byteLength;
    }
    return output;
  }

  private write(bytes: Uint8Array): void {
    const total = this.totalBytes + bytes.byteLength;
    if (total > this.limits.maxBytes) limitExceeded("CBOR output exceeds the configured document-size limit.");
    this.totalBytes = total;
    this.chunks.push(bytes);
  }

  private countItem(): void {
    this.items += 1;
    if (this.items > this.limits.maxItems) limitExceeded("CBOR item count exceeds the configured limit.");
  }

  private assertDepth(depth: number): void {
    if (depth > this.limits.maxDepth) limitExceeded("CBOR nesting depth exceeds the configured limit.");
  }

  private writeValue(value: DeterministicCborValue, depth: number): void {
    this.countItem();
    this.assertDepth(depth);

    if (value === null) {
      this.write(Uint8Array.of(0xf6));
      return;
    }
    if (value === false) {
      this.write(Uint8Array.of(0xf4));
      return;
    }
    if (value === true) {
      this.write(Uint8Array.of(0xf5));
      return;
    }
    if (typeof value === "number") {
      if (!Number.isSafeInteger(value)) invalidCbor("CBOR numbers must be safe integers.");
      this.write(value >= 0 ? encodeHead(0, BigInt(value)) : encodeHead(1, BigInt(-1 - value)));
      return;
    }
    if (typeof value === "string") {
      if (value.length > this.limits.maxTextBytes) limitExceeded("CBOR text string exceeds the configured limit.");
      assertWellFormedUtf16(value, "text");
      const bytes = utf8Encoder.encode(value);
      if (bytes.byteLength > this.limits.maxTextBytes) limitExceeded("CBOR text string exceeds the configured limit.");
      this.write(encodeHead(3, BigInt(bytes.byteLength)));
      this.write(bytes);
      return;
    }
    if (value instanceof Uint8Array) {
      if (value.byteLength > this.limits.maxByteStringBytes) limitExceeded("CBOR byte string exceeds the configured limit.");
      this.write(encodeHead(2, BigInt(value.byteLength)));
      this.write(value);
      return;
    }
    if (Array.isArray(value)) {
      if (value.length > this.limits.maxCollectionEntries) limitExceeded("CBOR array exceeds the configured entry limit.");
      const children = readDenseArray(value);
      this.write(encodeHead(4, BigInt(children.length)));
      for (const child of children) this.writeValue(child as DeterministicCborValue, depth + 1);
      return;
    }
    if (value instanceof Map) {
      const map = value as Map<DeterministicCborMapKey, DeterministicCborValue>;
      let prototype: object | null;
      let ownKeys: PropertyKey[];
      let entries: MapEntry[];
      try {
        prototype = Object.getPrototypeOf(map);
        ownKeys = Reflect.ownKeys(map);
      } catch {
        invalidCbor("CBOR map could not be inspected safely.");
      }
      if (prototype !== Map.prototype || ownKeys.length !== 0) {
        invalidCbor("CBOR maps must be ordinary Map instances without extra properties.");
      }
      if (map.size > this.limits.maxCollectionEntries) limitExceeded("CBOR map exceeds the configured entry limit.");
      try {
        entries = Array.from(Map.prototype.entries.call(map) as IterableIterator<MapEntry>);
      } catch {
        invalidCbor("CBOR map entries could not be read safely.");
      }
      const normalized: EncodedEntry[] = entries.map(([key, child]) => ({
        keyBytes: encodeMapKey(key, this.limits),
        value: child,
      }));
      normalized.sort((left, right) => compareBytes(left.keyBytes, right.keyBytes));
      for (let index = 1; index < normalized.length; index += 1) {
        if (compareBytes(normalized[index - 1]!.keyBytes, normalized[index]!.keyBytes) === 0) {
          invalidCbor("CBOR map contains distinct keys with the same encoded representation.");
        }
      }
      this.write(encodeHead(5, BigInt(normalized.length)));
      for (const entry of normalized) {
        this.countItem();
        this.assertDepth(depth + 1);
        this.write(entry.keyBytes);
        this.writeValue(entry.value, depth + 1);
      }
      return;
    }
    invalidCbor("Unsupported CBOR value type.");
  }
}

class CborDecoder {
  private offset = 0;
  private items = 0;

  constructor(private readonly bytes: Uint8Array, private readonly limits: ResolvedLimits) {}

  decode(): DeterministicCborValue {
    if (this.bytes.byteLength === 0) invalidCbor("CBOR input must not be empty.");
    if (this.bytes.byteLength > this.limits.maxBytes) limitExceeded("CBOR input exceeds the configured document-size limit.");
    const value = this.readValue(0);
    if (this.offset !== this.bytes.byteLength) invalidCbor("Trailing bytes follow the CBOR data item.");
    return value;
  }

  private countItem(): void {
    this.items += 1;
    if (this.items > this.limits.maxItems) limitExceeded("CBOR item count exceeds the configured limit.");
  }

  private readByte(): number {
    if (this.offset >= this.bytes.byteLength) invalidCbor("Unexpected end of CBOR input.");
    const value = this.bytes[this.offset]!;
    this.offset += 1;
    return value;
  }

  private readBytes(length: number): Uint8Array {
    if (length > this.bytes.byteLength - this.offset) invalidCbor("CBOR byte or text string is truncated.");
    const value = this.bytes.slice(this.offset, this.offset + length);
    this.offset += length;
    return value;
  }

  private readArgument(additional: number): bigint {
    if (additional < 24) return BigInt(additional);
    let length: number;
    let minimum: bigint;
    switch (additional) {
      case 24: length = 1; minimum = 24n; break;
      case 25: length = 2; minimum = 0x100n; break;
      case 26: length = 4; minimum = 0x1_0000n; break;
      case 27: length = 8; minimum = 0x1_0000_0000n; break;
      default: invalidCbor("Indefinite-length and reserved CBOR additional information is forbidden.");
    }
    if (length > this.bytes.byteLength - this.offset) invalidCbor("Truncated CBOR argument.");
    let result = 0n;
    for (let index = 0; index < length; index += 1) result = (result << 8n) | BigInt(this.readByte());
    if (result < minimum) invalidCbor("CBOR integer or length is not in its shortest form.");
    return result;
  }

  private safeInteger(argument: bigint): number {
    if (argument > MAX_SAFE_BIGINT) invalidCbor("CBOR integer exceeds the JavaScript safe-integer range.");
    return Number(argument);
  }

  private safeNegativeInteger(argument: bigint): number {
    if (argument > MAX_SAFE_NEGATIVE_ARGUMENT) invalidCbor("CBOR negative integer exceeds the JavaScript safe-integer range.");
    return -1 - Number(argument);
  }

  private readLength(argument: bigint, label: string, limit: number): number {
    if (argument > MAX_SAFE_BIGINT) invalidCbor(label + " exceeds the safe allocation range.");
    const length = Number(argument);
    if (length > limit) limitExceeded(label + " exceeds the configured limit.");
    if (length > this.bytes.byteLength - this.offset) invalidCbor(label + " is truncated.");
    return length;
  }

  private readText(length: number): string {
    const bytes = this.readBytes(length);
    try {
      return new TextDecoder("utf-8", { fatal: true, ignoreBOM: true }).decode(bytes);
    } catch {
      invalidCbor("CBOR text string is not valid UTF-8.");
    }
  }

  private readMapKey(depth: number): { key: DeterministicCborMapKey; encoded: Uint8Array } {
    this.countItem();
    if (depth > this.limits.maxDepth) limitExceeded("CBOR nesting depth exceeds the configured limit.");
    const start = this.offset;
    const initial = this.readByte();
    const major = initial >> 5;
    const additional = initial & 0x1f;
    if (major === 0) {
      return {
        key: this.safeInteger(this.readArgument(additional)),
        encoded: this.bytes.subarray(start, this.offset),
      };
    }
    if (major === 3) {
      const length = this.readLength(this.readArgument(additional), "CBOR map text key", this.limits.maxTextBytes);
      return {
        key: this.readText(length),
        encoded: this.bytes.subarray(start, this.offset),
      };
    }
    invalidCbor("CBOR map keys must be unsigned integers or text strings.");
  }

  private readValue(depth: number): DeterministicCborValue {
    this.countItem();
    if (depth > this.limits.maxDepth) limitExceeded("CBOR nesting depth exceeds the configured limit.");
    const initial = this.readByte();
    const major = initial >> 5;
    const additional = initial & 0x1f;

    if (major === 7) {
      if (additional === 20) return false;
      if (additional === 21) return true;
      if (additional === 22) return null;
      invalidCbor("CBOR floats and unsupported simple values are forbidden.");
    }
    if (major === 6) invalidCbor("CBOR tags are forbidden.");

    const argument = this.readArgument(additional);
    if (major === 0) return this.safeInteger(argument);
    if (major === 1) return this.safeNegativeInteger(argument);
    if (major === 2) return this.readBytes(this.readLength(argument, "CBOR byte string", this.limits.maxByteStringBytes));
    if (major === 3) return this.readText(this.readLength(argument, "CBOR text string", this.limits.maxTextBytes));
    if (major === 4) {
      const length = this.readLength(argument, "CBOR array", this.limits.maxCollectionEntries);
      if (length > this.limits.maxItems - this.items) limitExceeded("CBOR array exceeds the remaining item budget.");
      const values: DeterministicCborValue[] = [];
      for (let index = 0; index < length; index += 1) values.push(this.readValue(depth + 1));
      return values;
    }
    if (major === 5) {
      const length = this.readLength(argument, "CBOR map", this.limits.maxCollectionEntries);
      if (length > Math.floor((this.limits.maxItems - this.items) / 2)) {
        limitExceeded("CBOR map exceeds the remaining item budget.");
      }
      const result = new Map<DeterministicCborMapKey, DeterministicCborValue>();
      let previousKeyBytes: Uint8Array | undefined;
      for (let index = 0; index < length; index += 1) {
        const entry = this.readMapKey(depth + 1);
        if (previousKeyBytes !== undefined) {
          const order = compareBytes(previousKeyBytes, entry.encoded);
          if (order === 0) invalidCbor("CBOR map contains a duplicate key.");
          if (order > 0) invalidCbor("CBOR map keys are not in deterministic encoded-key order.");
        }
        previousKeyBytes = entry.encoded;
        result.set(entry.key, this.readValue(depth + 1));
      }
      return result;
    }
    invalidCbor("Unsupported CBOR major type.");
  }
}

/** Encode one value using the restricted RFC 8949 core-deterministic profile. */
export function encodeDeterministicCbor(
  value: DeterministicCborValue,
  limits?: DeterministicCborLimits,
): Uint8Array {
  return new CborEncoder(resolveLimits(limits)).encode(value);
}

/** Decode exactly one canonical MJKTIX CBOR data item and reject all trailing bytes. */
export function decodeDeterministicCbor(
  input: Uint8Array | ArrayBuffer,
  limits?: DeterministicCborLimits,
): DeterministicCborValue {
  const resolved = resolveLimits(limits);
  let byteLength: number;
  if (input instanceof Uint8Array || input instanceof ArrayBuffer) {
    byteLength = input.byteLength;
  } else {
    invalidCbor("CBOR input must be a Uint8Array or ArrayBuffer.");
  }
  if (byteLength > resolved.maxBytes) limitExceeded("CBOR input exceeds the configured document-size limit.");
  return new CborDecoder(copyBytes(input), resolved).decode();
}
