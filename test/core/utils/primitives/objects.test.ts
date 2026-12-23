import { describe, expect, it } from "vitest";
import { getOwnDataProperty, isPlainRecord } from "../../../../src/core/utils/primitives/objects.js";

describe("core object primitives", () => {
  it("recognizes ordinary and null-prototype records only", () => {
    expect(isPlainRecord({ value: 1 })).toBe(true);
    expect(isPlainRecord(Object.create(null))).toBe(true);
    expect(isPlainRecord([])).toBe(false);
    expect(isPlainRecord(new Date())).toBe(false);
    expect(isPlainRecord(Object.create({ inherited: true }))).toBe(false);
  });

  it("rejects accessors, symbols, and non-enumerable properties without invoking getters", () => {
    let getterCalls = 0;
    const accessor = Object.defineProperty({}, "value", {
      enumerable: true,
      get() {
        getterCalls += 1;
        return 1;
      },
    });
    const withSymbol = { value: 1, [Symbol("hidden")]: 2 };
    const withNonEnumerable = Object.defineProperty({ value: 1 }, "hidden", { value: true, enumerable: false });

    expect(isPlainRecord(accessor)).toBe(false);
    expect(isPlainRecord(withSymbol)).toBe(false);
    expect(isPlainRecord(withNonEnumerable)).toBe(false);
    expect(getterCalls).toBe(0);
  });

  it("fails closed when proxy inspection traps throw", () => {
    const prototypeTrap = new Proxy({}, { getPrototypeOf() { throw new Error("blocked"); } });
    const ownKeysTrap = new Proxy({}, { ownKeys() { throw new Error("blocked"); } });
    const revoked = Proxy.revocable({}, {});
    revoked.revoke();

    expect(isPlainRecord(prototypeTrap)).toBe(false);
    expect(isPlainRecord(ownKeysTrap)).toBe(false);
    expect(isPlainRecord(revoked.proxy)).toBe(false);
  });

  it("reads only own data properties and never invokes accessors", () => {
    let getterCalls = 0;
    const input = Object.create({ inherited: "parent" }) as Record<string, unknown>;
    Object.defineProperty(input, "plain", { value: 42, enumerable: true });
    Object.defineProperty(input, "accessor", {
      enumerable: true,
      get() { getterCalls += 1; return "unsafe"; },
    });

    expect(getOwnDataProperty(input, "plain")).toBe(42);
    expect(getOwnDataProperty(input, "accessor")).toBeUndefined();
    expect(getOwnDataProperty(input, "inherited")).toBeUndefined();
    expect(getOwnDataProperty(input, "missing")).toBeUndefined();
    expect(getterCalls).toBe(0);
  });

  it("returns undefined when own-property descriptor inspection throws", () => {
    const input = new Proxy({}, { getOwnPropertyDescriptor() { throw new Error("blocked"); } }) as Record<string, unknown>;
    expect(getOwnDataProperty(input, "value")).toBeUndefined();
  });
});
