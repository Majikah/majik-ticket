import { MAJIK_TICKET_ERROR, MajikTicketValidationError } from "../errors/errors.js";
import type { MajikTicketErrorCode } from "../errors/errors.js";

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


const SECRET_PROPERTY_TOKENS = new Set([
  "seed", "seeds", "mnemonic", "mnemonics", "secret", "secrets",
  "passphrase", "passphrases", "password", "passwords", "passcode", "passcodes",
  "credential", "credentials",
]);

const SECRET_PROPERTY_PAIRS = [
  ["private", "key"], ["secret", "key"], ["symmetric", "key"],
  ["encryption", "key"], ["decryption", "key"], ["signing", "key"],
  ["content", "key"], ["raw", "key"], ["shared", "secret"],
  ["derived", "secret"], ["activation", "secret"], ["unlock", "secret"],
  ["otp", "secret"], ["totp", "secret"], ["seed", "phrase"],
  ["recovery", "phrase"], ["recovery", "code"], ["recovery", "key"],
  ["mnemonic", "phrase"], ["pass", "phrase"], ["api", "key"], ["api", "token"],
  ["client", "secret"], ["access", "token"], ["refresh", "token"],
  ["auth", "token"], ["bearer", "token"], ["session", "token"],
  ["device", "token"], ["verification", "token"], ["keyvault", "backup"],
  ["keystore", "backup"], ["wallet", "backup"], ["account", "export"],
] as const;

/**
 * Reject property names that strongly indicate private or reusable secret
 * material. This is a conservative name-based guard, not secret-value
 * detection: arbitrary application text values are never scanned.
 */
export function assertSafePublicJsonKey(
  key: string,
  field: string,
  code: MajikTicketErrorCode = MAJIK_TICKET_ERROR.INVALID_TICKET,
): void {
  const normalized = key
    .normalize("NFKC")
    .replace(/([a-z0-9])([A-Z])/g, "$1 $2")
    .toLowerCase();
  const tokens = normalized.split(/[^a-z0-9]+/).filter(Boolean);
  // Public key IDs, references, and fingerprints are not key material.
  const suffix = tokens[tokens.length - 1];
  if (suffix === "id" || suffix === "ref" || suffix === "reference" || suffix === "fingerprint") {
    return;
  }
  const compact = tokens.join("");
  const hasPair = (first: string, second: string): boolean =>
    tokens.some((token, index) => token === first && tokens[index + 1] === second);
  const compactFragments = [
    "privatekey", "secretkey", "symmetrickey", "encryptionkey",
    "decryptionkey", "signingkey", "contentkey", "rawkey",
    "keymaterial", "keybackup", "keyvaultbackup", "keystorebackup",
    "walletbackup", "accountbackup", "unlockedaccountexport",
    "apikey", "apitoken",
  ];
  const forbidden = tokens.some((token) => SECRET_PROPERTY_TOKENS.has(token)) ||
    compactFragments.some((fragment) => compact.includes(fragment)) ||
    SECRET_PROPERTY_PAIRS.some(([first, second]) => hasPair(first, second)) ||
    (tokens.includes("unlocked") && hasPair("account", "export"));

  if (forbidden) {
    throw new MajikTicketValidationError(
      "Property names that indicate private or reusable secret material are not permitted in MJKTIX data.",
      field,
      code,
    );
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

/**
 * Deep-freeze plain data objects and arrays without invoking getters.
 * Typed byte arrays remain mutable JavaScript primitives and are not used as
 * direct writable domain fields in the Phase 1 ticket claim model.
 */
export function deepFreeze<T>(value: T): T {
  if (value === null || typeof value !== "object") return value;
  if (value instanceof Uint8Array || value instanceof Date) return value;

  if (Array.isArray(value)) {
    for (let index = 0; index < value.length; index++) {
      const descriptor = Object.getOwnPropertyDescriptor(value, String(index));
      if (descriptor && "value" in descriptor) deepFreeze(descriptor.value);
    }
    return (Object.isFrozen(value) ? value : Object.freeze(value)) as T;
  }

  if (isPlainRecord(value)) {
    for (const key of Reflect.ownKeys(value)) {
      const descriptor = Object.getOwnPropertyDescriptor(value, key);
      if (descriptor && "value" in descriptor) deepFreeze(descriptor.value);
    }
    return (Object.isFrozen(value) ? value : Object.freeze(value)) as T;
  }

  // External class instances are opaque adapter values. Do not introspect
  // them or invoke getters; their owning adapter defines their immutability.
  return value;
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
      for (const key of Reflect.ownKeys(current)) {
        if (key === "length") continue;
        if (typeof key !== "string" || !/^(0|[1-9]\d*)$/.test(key) || Number(key) >= current.length) {
          throw new MajikTicketValidationError(`${field} contains a non-index array property.`, field);
        }
        const descriptor = Object.getOwnPropertyDescriptor(current, key);
        if (!descriptor || !("value" in descriptor) || !descriptor.enumerable) {
          throw new MajikTicketValidationError(`${field} must not contain array accessors.`, field);
        }
      }
      for (let index = 0; index < current.length; index++) {
        const descriptor = Object.getOwnPropertyDescriptor(current, String(index));
        if (!descriptor || !("value" in descriptor) || !descriptor.enumerable) {
          throw new MajikTicketValidationError(`${field} must be a dense data array.`, field);
        }
        visit(descriptor.value, depth + 1);
      }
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
      assertSafePublicJsonKey(key, field + "." + key);
      visit(child, depth + 1);
    }
    ancestors.delete(current);
  };

  visit(value, 0);
}
