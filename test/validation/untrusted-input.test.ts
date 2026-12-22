import { describe, expect, it } from "vitest";
import { assertJsonValue, deepFreeze, isPlainRecord } from "../../src/validation/common.js";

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

  it("freezes nested values even when the outer container was frozen first", () => {
    const nested = { value: 1 };
    const container = Object.freeze([nested]);
    deepFreeze(container);
    expect(Object.isFrozen(nested)).toBe(true);
  });
});
