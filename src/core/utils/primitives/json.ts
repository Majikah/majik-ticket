import { MAJIK_TICKET_ERROR, MajikTicketValidationError } from "../../errors/errors.js";
import type { MajikTicketErrorCode } from "../../errors/errors.js";
import { assertSafePublicJsonKey } from "../../validation/common.js";

export const MAX_JSON_BYTES = 4_194_304;
export const MAX_JSON_DEPTH = 16;
export const MAX_JSON_ITEMS = 16_384;
export const MAX_JSON_COLLECTION_ENTRIES = 256;
export const MAX_JSON_STRING_BYTES = 16_384;
// Base64 is a binary transport representation, not ordinary metadata text.
// This admits the maximum padded Base64 expansion of the 64 KiB metadata cap.
export const MAX_METADATA_BASE64_STRING_BYTES = 4 * Math.ceil(65_536 / 3);
const FORBIDDEN_KEYS = new Set(["__proto__", "constructor", "prototype"]);

function fail(message: string, field = "json", code: MajikTicketErrorCode = MAJIK_TICKET_ERROR.INVALID_JSON): never {
  throw new MajikTicketValidationError(message, field, code);
}

/** Whether a JavaScript string contains only well-formed UTF-16 surrogate pairs. */
export function isWellFormedUnicodeString(value: string): boolean {
  for (let index = 0; index < value.length; index += 1) {
    const unit = value.charCodeAt(index);
    if (unit >= 0xd800 && unit <= 0xdbff) {
      const next = value.charCodeAt(index + 1);
      if (!(next >= 0xdc00 && next <= 0xdfff)) return false;
      index += 1;
    } else if (unit >= 0xdc00 && unit <= 0xdfff) {
      return false;
    }
  }
  return true;
}

/** Count a string's UTF-8 representation in bytes. */
export function utf8ByteLength(value: string): number {
  return new TextEncoder().encode(value).byteLength;
}

function assertStringBudget(value: string, field: string, maxBytes = MAX_JSON_STRING_BYTES): void {
  if (!isWellFormedUnicodeString(value)) fail("JSON text contains an unpaired surrogate.", field);
  if (utf8ByteLength(value) > maxBytes) {
    fail("JSON string exceeds the MJKTIX V1 text-string limit.", field, MAJIK_TICKET_ERROR.INPUT_LIMIT_EXCEEDED);
  }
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
      estimatedBytes += utf8ByteLength(value);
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
      estimatedBytes += utf8ByteLength(key);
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
