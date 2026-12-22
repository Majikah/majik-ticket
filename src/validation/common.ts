import { MajikTicketValidationError } from "../errors/errors.js";

/** Plain own-data-property record guard for untrusted JavaScript input. */
export function isPlainRecord(value: unknown): value is Record<string, unknown> {
  if (value === null || typeof value !== "object" || Array.isArray(value)) return false;
  try {
    const prototype = Object.getPrototypeOf(value);
    if (prototype !== Object.prototype && prototype !== null) return false;
    // Ticket/domain inputs are JSON-like data. Reject accessors, symbols, and
    // non-enumerable custom properties rather than executing caller code.
    for (const key of Reflect.ownKeys(value)) {
      if (typeof key !== "string") return false;
      const descriptor = Object.getOwnPropertyDescriptor(value, key);
      if (!descriptor || !("value" in descriptor) || !descriptor.enumerable) {
        return false;
      }
    }
    return true;
  } catch {
    return false;
  }
}

/** Read only an own data property; accessors are deliberately not invoked. */
export function getOwnDataProperty(
  value: Record<string, unknown>,
  key: string,
): unknown {
  try {
    const descriptor = Object.getOwnPropertyDescriptor(value, key);
    return descriptor && "value" in descriptor ? descriptor.value : undefined;
  } catch {
    return undefined;
  }
}

/** Assert a bounded, non-empty string. */
export function assertNonEmptyString(
  value: unknown,
  field: string,
  maxLength = 1024,
): asserts value is string {
  if (
    typeof value !== "string" ||
    value.length === 0 ||
    value.trim() !== value ||
    value.length > maxLength ||
    /[\u0000-\u001f\u007f]/.test(value)
  ) {
    throw new MajikTicketValidationError(
      `${field} must be a non-empty string of at most ${maxLength} characters.`,
      field,
    );
  }
}

/** Assert a positive safe integer. */
export function assertPositiveInteger(value: unknown, field: string): asserts value is number {
  if (!Number.isSafeInteger(value) || (value as number) <= 0) {
    throw new MajikTicketValidationError(`${field} must be a positive safe integer.`, field);
  }
}

/**
 * Accept canonical UTC timestamps with or without a zero-millisecond suffix.
 * Offsets and locale-dependent date strings are intentionally rejected.
 */
export function assertCanonicalUtcTimestamp(
  value: unknown,
  field: string,
): asserts value is string {
  if (
    typeof value !== "string" ||
    !/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(?:\.\d{3})?Z$/.test(value)
  ) {
    throw new MajikTicketValidationError(
      `${field} must be an absolute UTC ISO 8601 timestamp.`,
      field,
    );
  }
  const normalized = value.endsWith("Z") && !value.includes(".")
    ? value.slice(0, -1) + ".000Z"
    : value;
  const parsed = Date.parse(value);
  if (!Number.isFinite(parsed) || new Date(parsed).toISOString() !== normalized) {
    throw new MajikTicketValidationError(
      `${field} must be a valid canonical UTC timestamp.`,
      field,
    );
  }
}

/** Deep-freeze ordinary objects and arrays; byte arrays remain provider-owned values. */
export function deepFreeze<T>(value: T): T {
  if (value === null || typeof value !== "object" || Object.isFrozen(value)) return value;
  if (value instanceof Uint8Array || value instanceof Date) return value;
  for (const child of Object.values(value as Record<string, unknown>)) {
    deepFreeze(child);
  }
  return Object.freeze(value);
}

/** Validate a bounded JSON-compatible extension/metadata value. */
export function assertJsonValue(
  value: unknown,
  field: string,
  maxDepth = 12,
): asserts value is import("../domain/types.js").TicketJsonValue {
  const ancestors = new Set<object>();

  const visit = (current: unknown, depth: number): void => {
    if (depth > maxDepth) {
      throw new MajikTicketValidationError(`${field} exceeds the maximum JSON nesting depth.`, field);
    }
    if (
      current === null ||
      typeof current === "string" ||
      typeof current === "boolean" ||
      (typeof current === "number" && Number.isFinite(current))
    ) return;
    if (Array.isArray(current)) {
      if (ancestors.has(current)) {
        throw new MajikTicketValidationError(`${field} must not contain cycles.`, field);
      }
      ancestors.add(current);
      for (const entry of current) visit(entry, depth + 1);
      ancestors.delete(current);
      return;
    }
    if (!isPlainRecord(current)) {
      throw new MajikTicketValidationError(`${field} must contain only JSON-compatible values.`, field);
    }
    if (ancestors.has(current)) {
      throw new MajikTicketValidationError(`${field} must not contain cycles.`, field);
    }
    ancestors.add(current);
    for (const [key, child] of Object.entries(current)) {
      if (key === "__proto__" || key === "constructor" || key === "prototype") {
        throw new MajikTicketValidationError(`${field} contains a disallowed property name.`, field);
      }
      visit(child, depth + 1);
    }
    ancestors.delete(current);
  };

  visit(value, 0);
}
