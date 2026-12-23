import { MajikTicketValidationError, MAJIK_TICKET_ERROR } from "../errors/errors.js";
import type { MajikTicketErrorCode } from "../errors/errors.js";
import { assertSafePublicJsonKey } from "./common.js";

const MAX_JSON_BYTES = 4_194_304;
const MAX_METADATA_REFRESH_JSON_BYTES = 25 * 1024 * 1024;
const MAX_JSON_DEPTH = 16;
const MAX_JSON_ITEMS = 16_384;
const MAX_JSON_COLLECTION_ENTRIES = 256;
const MAX_JSON_STRING_BYTES = 16_384;
// Base64 is a binary transport representation, not ordinary metadata text.
// This admits the maximum padded Base64 expansion of the 64 KiB metadata cap.
export const MAX_METADATA_BASE64_STRING_BYTES = 4 * Math.ceil(65_536 / 3);
const FORBIDDEN_KEYS = new Set(["__proto__", "constructor", "prototype"]);
const encoder = new TextEncoder();

function fail(
  message: string,
  field = "json",
  code: MajikTicketErrorCode = MAJIK_TICKET_ERROR.INVALID_JSON,
): never {
  throw new MajikTicketValidationError(message, field, code);
}

function assertWellFormedString(value: string, field: string): void {
  for (let index = 0; index < value.length; index += 1) {
    const unit = value.charCodeAt(index);
    if (unit >= 0xd800 && unit <= 0xdbff) {
      const next = value.charCodeAt(index + 1);
      if (!(next >= 0xdc00 && next <= 0xdfff)) {
        fail("JSON text contains an unpaired high surrogate.", field);
      }
      index += 1;
    } else if (unit >= 0xdc00 && unit <= 0xdfff) {
      fail("JSON text contains an unpaired low surrogate.", field);
    }
  }
}

function assertStringBudget(
  value: string,
  field: string,
  maxBytes = MAX_JSON_STRING_BYTES,
): void {
  assertWellFormedString(value, field);
  if (encoder.encode(value).byteLength > maxBytes) {
    fail("JSON string exceeds the MJKTIX V1 text-string limit.", field, MAJIK_TICKET_ERROR.INPUT_LIMIT_EXCEEDED);
  }
}

class StrictJsonReader {
  private offset = 0;
  private items = 0;

  constructor(
    private readonly source: string,
    private readonly maxInputBytes: number = MAX_JSON_BYTES,
    private readonly rootStringBudget: number = MAX_JSON_STRING_BYTES,
  ) {}

  parse(): unknown {
    if (encoder.encode(this.source).byteLength > this.maxInputBytes) {
      fail(
        this.maxInputBytes === MAX_JSON_BYTES
          ? "JSON input exceeds the MJKTIX V1 document-size limit."
          : "JSON input exceeds the configured response-size limit.",
        "json",
        MAJIK_TICKET_ERROR.INPUT_LIMIT_EXCEEDED,
      );
    }
    this.skipWhitespace();
    const value = this.readValue(0, this.rootStringBudget);
    this.skipWhitespace();
    if (this.offset !== this.source.length) {
      fail("Unexpected trailing content after the JSON value.");
    }
    return value;
  }

  private countItem(): void {
    this.items += 1;
    if (this.items > MAX_JSON_ITEMS) {
      fail("JSON item count exceeds the MJKTIX V1 limit.", "json", MAJIK_TICKET_ERROR.INPUT_LIMIT_EXCEEDED);
    }
  }

  private skipWhitespace(): void {
    while (this.offset < this.source.length) {
      const code = this.source.charCodeAt(this.offset);
      if (code === 0x20 || code === 0x09 || code === 0x0a || code === 0x0d) {
        this.offset += 1;
      } else {
        break;
      }
    }
  }

  private readValue(depth: number, stringBudget = MAX_JSON_STRING_BYTES): unknown {
    if (depth > MAX_JSON_DEPTH) {
      fail("JSON nesting exceeds the MJKTIX V1 limit.", "json", MAJIK_TICKET_ERROR.INPUT_LIMIT_EXCEEDED);
    }
    this.countItem();
    this.skipWhitespace();
    const character = this.source[this.offset];
    if (character === "{") return this.readObject(depth, stringBudget);
    if (character === "[") return this.readArray(depth, stringBudget);
    if (character === '"') return this.readString(stringBudget);
    if (character === "t" && this.source.slice(this.offset, this.offset + 4) === "true") {
      this.offset += 4;
      return true;
    }
    if (character === "f" && this.source.slice(this.offset, this.offset + 5) === "false") {
      this.offset += 5;
      return false;
    }
    if (character === "n" && this.source.slice(this.offset, this.offset + 4) === "null") {
      this.offset += 4;
      return null;
    }
    if (character === "-" || (character !== undefined && character >= "0" && character <= "9")) {
      return this.readInteger();
    }
    fail("JSON contains an invalid or unsupported value.");
  }

  private readObject(depth: number, stringBudget: number): Record<string, unknown> {
    this.offset += 1;
    this.skipWhitespace();
    const result = Object.create(null) as Record<string, unknown>;
    const seen = new Set<string>();
    let entries = 0;
    if (this.source[this.offset] === "}") {
      this.offset += 1;
      return result;
    }
    while (true) {
      this.skipWhitespace();
      if (this.source[this.offset] !== '"') {
        fail("JSON object member names must be strings.");
      }
      this.countItem();
      const key = this.readString();
      if (FORBIDDEN_KEYS.has(key)) {
        fail("JSON object contains a disallowed property name.", key);
      }
      if (seen.has(key)) {
        fail("JSON object contains a duplicate property name.", key);
      }
      seen.add(key);
      entries += 1;
      if (entries > MAX_JSON_COLLECTION_ENTRIES) {
        fail("JSON object exceeds the MJKTIX V1 collection limit.", "json", MAJIK_TICKET_ERROR.INPUT_LIMIT_EXCEEDED);
      }
      this.skipWhitespace();
      if (this.source[this.offset] !== ":") fail("JSON object member is missing a colon.", key);
      this.offset += 1;
      const childStringBudget = depth === 0 && key === "metadata"
        ? MAX_METADATA_BASE64_STRING_BYTES
        : stringBudget;
      const child = this.readValue(depth + 1, childStringBudget);
      Object.defineProperty(result, key, {
        value: child,
        enumerable: true,
        configurable: true,
        writable: true,
      });
      this.skipWhitespace();
      const delimiter = this.source[this.offset];
      if (delimiter === "}") {
        this.offset += 1;
        return result;
      }
      if (delimiter !== ",") fail("JSON object members must be separated by commas.");
      this.offset += 1;
    }
  }

  private readArray(depth: number, stringBudget: number): unknown[] {
    this.offset += 1;
    this.skipWhitespace();
    const result: unknown[] = [];
    if (this.source[this.offset] === "]") {
      this.offset += 1;
      return result;
    }
    while (true) {
      if (result.length >= MAX_JSON_COLLECTION_ENTRIES) {
        fail("JSON array exceeds the MJKTIX V1 collection limit.", "json", MAJIK_TICKET_ERROR.INPUT_LIMIT_EXCEEDED);
      }
      result.push(this.readValue(depth + 1, stringBudget));
      this.skipWhitespace();
      const delimiter = this.source[this.offset];
      if (delimiter === "]") {
        this.offset += 1;
        return result;
      }
      if (delimiter !== ",") fail("JSON array values must be separated by commas.");
      this.offset += 1;
    }
  }

  private readString(maxBytes = MAX_JSON_STRING_BYTES): string {
    const start = this.offset;
    this.offset += 1;
    while (this.offset < this.source.length) {
      const code = this.source.charCodeAt(this.offset);
      if (code === 0x22) {
        this.offset += 1;
        let value: unknown;
        try {
          value = JSON.parse(this.source.slice(start, this.offset));
        } catch {
          fail("JSON string literal is malformed.");
        }
        if (typeof value !== "string") fail("JSON string literal is malformed.");
        assertStringBudget(value, "json.string", maxBytes);
        return value;
      }
      if (code < 0x20) fail("JSON strings cannot contain unescaped control characters.");
      if (code === 0x5c) {
        this.offset += 2;
      } else {
        this.offset += 1;
      }
    }
    fail("JSON string literal is unterminated.");
  }

  private readInteger(): number {
    const start = this.offset;
    while (this.offset < this.source.length && /[0-9eE+.-]/.test(this.source[this.offset]!)) {
      this.offset += 1;
    }
    const token = this.source.slice(start, this.offset);
    if (!/^-?(?:0|[1-9][0-9]*)$/.test(token)) {
      fail("Floating-point and exponent-form numbers are not permitted in MJKTIX V1 JSON.");
    }
    const value = Number(token);
    if (!Number.isSafeInteger(value)) {
      fail("JSON numeric values must be safe integers.", "json.number", MAJIK_TICKET_ERROR.INPUT_LIMIT_EXCEEDED);
    }
    return value === 0 ? 0 : value;
  }
}

/**
 * Parse strict JSON with duplicate-name detection and V1-compatible bounds.
 * Native JSON.parse alone cannot detect duplicate object member names.
 */
export interface StrictJsonTextOptions {
  /** Optional request-scoped input ceiling. Never exceeds the 25 MiB refresh bound. */
  readonly maxInputBytes?: number;
  /** Optional root-value string ceiling. Never exceeds the V1 metadata Base64 bound. */
  readonly maxStringBytes?: number;
}

/**
 * Parse strict JSON with duplicate-name detection and bounded, optional
 * request-scoped limits. The defaults remain the ordinary V1 document limits;
 * metadata refresh may raise only the raw response-input ceiling.
 */
export function parseStrictJsonText(text: string, options: StrictJsonTextOptions = {}): unknown {
  if (typeof text !== "string") {
    fail("JSON text input must be a string.");
  }
  if (!options || typeof options !== "object") {
    throw new TypeError("Strict JSON parser options must be an object.");
  }
  const maxInputBytes = options.maxInputBytes ?? MAX_JSON_BYTES;
  const maxStringBytes = options.maxStringBytes ?? MAX_JSON_STRING_BYTES;
  if (!Number.isSafeInteger(maxInputBytes) || maxInputBytes < 1 || maxInputBytes > MAX_METADATA_REFRESH_JSON_BYTES) {
    throw new RangeError("Strict JSON input limit must be between 1 and 26214400 bytes.");
  }
  if (!Number.isSafeInteger(maxStringBytes) || maxStringBytes < 1 || maxStringBytes > MAX_METADATA_BASE64_STRING_BYTES) {
    throw new RangeError("Strict JSON string limit exceeds the supported V1 metadata bound.");
  }
  return new StrictJsonReader(text, maxInputBytes, maxStringBytes).parse();
}

/**
 * Copy an arbitrary JavaScript value into a safe JSON data tree. It rejects
 * accessors, symbols, sparse arrays, custom prototypes, cycles, and values
 * that JSON cannot represent without changing their meaning.
 */
export function snapshotJsonValue(input: unknown): unknown {
  const ancestors = new Set<object>();
  let items = 0;
  let estimatedBytes = 0;

  const countItem = (field: string): void => {
    items += 1;
    if (items > MAX_JSON_ITEMS) {
      fail("JSON-compatible input exceeds the MJKTIX V1 item limit.", field, MAJIK_TICKET_ERROR.INPUT_LIMIT_EXCEEDED);
    }
  };

  const clone = (
    value: unknown,
    field: string,
    depth: number,
    stringBudget = MAX_JSON_STRING_BYTES,
  ): unknown => {
    countItem(field);
    if (depth > MAX_JSON_DEPTH) {
      fail("JSON-compatible input exceeds the MJKTIX V1 nesting limit.", field, MAJIK_TICKET_ERROR.INPUT_LIMIT_EXCEEDED);
    }
    if (value === null || typeof value === "boolean") return value;
    if (typeof value === "string") {
      assertStringBudget(value, field, stringBudget);
      estimatedBytes += encoder.encode(value).byteLength;
      if (estimatedBytes > MAX_JSON_BYTES) {
        fail("JSON-compatible input exceeds the MJKTIX V1 size limit.", field, MAJIK_TICKET_ERROR.INPUT_LIMIT_EXCEEDED);
      }
      return value;
    }
    if (typeof value === "number") {
      if (!Number.isSafeInteger(value)) {
        fail("JSON-compatible numeric values must be safe integers.", field);
      }
      return value === 0 ? 0 : value;
    }
    if (typeof value !== "object" || value === null) {
      fail("Input contains a value that JSON cannot represent safely.", field);
    }
    if (ancestors.has(value)) fail("JSON-compatible input must not contain cycles.", field);

    if (Array.isArray(value)) {
      let prototype: object | null;
      let keys: PropertyKey[];
      try {
        prototype = Object.getPrototypeOf(value);
        keys = Reflect.ownKeys(value);
      } catch {
        fail("Array could not be inspected safely.", field);
      }
      if (prototype !== Array.prototype || value.length > MAX_JSON_COLLECTION_ENTRIES) {
        fail("Arrays must be ordinary arrays within the MJKTIX V1 collection limit.", field);
      }
      for (const key of keys) {
        if (key === "length") continue;
        if (typeof key !== "string" || !/^(0|[1-9][0-9]*)$/.test(key) || Number(key) >= value.length) {
          fail("Arrays cannot contain symbols or extra properties.", field);
        }
        const descriptor = Object.getOwnPropertyDescriptor(value, key);
        if (!descriptor || !("value" in descriptor) || !descriptor.enumerable) {
          fail("Array elements must be enumerable own data properties.", field);
        }
      }
      ancestors.add(value);
      const output: unknown[] = [];
      for (let index = 0; index < value.length; index += 1) {
        const descriptor = Object.getOwnPropertyDescriptor(value, String(index));
        if (!descriptor || !("value" in descriptor) || !descriptor.enumerable) {
          fail("Arrays must be dense and cannot contain accessors.", field);
        }
        output.push(clone(descriptor.value, field + "[" + index + "]", depth + 1, stringBudget));
      }
      ancestors.delete(value);
      return output;
    }

    let prototype: object | null;
    let keys: PropertyKey[];
    try {
      prototype = Object.getPrototypeOf(value);
      keys = Reflect.ownKeys(value);
    } catch {
      fail("Object could not be inspected safely.", field);
    }
    if (prototype !== Object.prototype && prototype !== null) {
      fail("Objects must use the ordinary or null prototype.", field);
    }
    if (keys.length > MAX_JSON_COLLECTION_ENTRIES) {
      fail("Object exceeds the MJKTIX V1 collection limit.", field, MAJIK_TICKET_ERROR.INPUT_LIMIT_EXCEEDED);
    }
    const output = Object.create(null) as Record<string, unknown>;
    ancestors.add(value);
    for (const key of keys) {
      if (typeof key !== "string" || FORBIDDEN_KEYS.has(key)) {
        fail("Objects cannot contain symbol or disallowed property names.", field);
      }
      assertSafePublicJsonKey(key, field + "." + key, MAJIK_TICKET_ERROR.INVALID_JSON);
      assertStringBudget(key, field + ".<key>");
      const descriptor = Object.getOwnPropertyDescriptor(value, key);
      if (!descriptor || !("value" in descriptor) || !descriptor.enumerable) {
        fail("Objects must contain enumerable own data properties only.", field + "." + key);
      }
      estimatedBytes += encoder.encode(key).byteLength;
      if (estimatedBytes > MAX_JSON_BYTES) {
        fail("JSON-compatible input exceeds the MJKTIX V1 size limit.", field, MAJIK_TICKET_ERROR.INPUT_LIMIT_EXCEEDED);
      }
      Object.defineProperty(output, key, {
        value: clone(
          descriptor.value,
          field + "." + key,
          depth + 1,
          field === "json" && key === "metadata"
            ? MAX_METADATA_BASE64_STRING_BYTES
            : stringBudget,
        ),
        enumerable: true,
        configurable: true,
        writable: true,
      });
    }
    ancestors.delete(value);
    return output;
  };

  try {
    return clone(input, "json", 0);
  } catch (cause) {
    if (cause instanceof MajikTicketValidationError) throw cause;
    fail("JSON-compatible input could not be inspected safely.");
  }
}
