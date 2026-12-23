import { describe, expect, it } from "vitest";
import { assertJsonValue, deepFreeze, isPlainRecord } from "../../src/core/validation/common.js";
import { MAJIK_TICKET_ERROR } from "../../src/core/errors/errors.js";
import { snapshotJsonValue } from "../../src/core/validation/strict-json.js";

describe("untrusted data validation helpers", () => {
  it("rejects accessor-backed plain records without invoking getters", () => {
    let called = false;
    const input = Object.defineProperty({}, "value", {
      enumerable: true,
      get() {
        called = true;
        return "unsafe";
      },
    });
    expect(isPlainRecord(input)).toBe(false);
    expect(called).toBe(false);
  });

  it("rejects sparse arrays and array accessors in JSON-like data", () => {
    const sparse = new Array(2);
    expect(() => assertJsonValue(sparse, "metadata.items")).toThrow(/dense data array/);

    let called = false;
    const accessor: unknown[] = [];
    Object.defineProperty(accessor, "0", {
      enumerable: true,
      configurable: true,
      get() {
        called = true;
        return "unsafe";
      },
    });
    accessor.length = 1;
    expect(() => assertJsonValue(accessor, "metadata.items")).toThrow(/array accessors/);
    expect(called).toBe(false);
  });

  it("rejects cyclic objects and prototype-sensitive property names", () => {
    const cyclic: { self?: unknown } = {};
    cyclic.self = cyclic;
    expect(() => assertJsonValue(cyclic, "metadata")).toThrow(/cycles/);
    const unsafe = Object.create(null) as Record<string, unknown>;
    unsafe.__proto__ = "blocked";
    expect(() => assertJsonValue(unsafe, "metadata")).toThrow(/disallowed/);
  });

  it("rejects high-confidence reusable-secret property names across normalized spellings", () => {
    const secretKeys = [
      "privateKey", "private_key_pem", "SECRET-KEY", "seed", "seedPhrase",
      "mnemonic", "recoveryPhrase", "recoveryCode", "passphrase", "password",
      "symmetricKey", "sharedSecret", "activationSecret", "apiKey", "accessToken",
      "clientSecret", "keyVaultBackup", "ｐｒｉｖａｔｅＫｅｙ",
    ];

    for (const key of secretKeys) {
      const value = Object.create(null) as Record<string, unknown>;
      Object.defineProperty(value, key, {
        value: "test-only-placeholder",
        enumerable: true,
      });
      expect(() => snapshotJsonValue(value), key).toThrow(
        expect.objectContaining({ code: MAJIK_TICKET_ERROR.INVALID_JSON }),
      );
      expect(() => assertJsonValue(value, "extensions[0].value"), key).toThrow(
        /private or reusable secret material/,
      );
    }
  });

  it("does not scan ordinary text values for secret-looking words", () => {
    const value = {
      description: "This explanation mentions private keys, seed phrases, and passwords.",
      label: "Public access information",
    };
    expect(snapshotJsonValue(value)).toEqual(value);
    expect(() => assertJsonValue(value, "extensions[0].value")).not.toThrow();
  });

  it("preserves public key IDs and fingerprints", () => {
    const value = {
      authorityKeyId: "authority-key-1",
      signingKeyId: "issuer-key-1",
      publicKeyFingerprint: "public-fingerprint",
    };
    expect(() => snapshotJsonValue(value)).not.toThrow();
    expect(() => assertJsonValue(value, "extensions[0].value")).not.toThrow();
  });

  it("freezes nested values even when the outer container was frozen first", () => {
    const nested = { value: 1 };
    const container = Object.freeze([nested]);
    deepFreeze(container);
    expect(Object.isFrozen(nested)).toBe(true);
  });
});
