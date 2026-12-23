import { describe, expect, it } from "vitest";
import { isWellFormedUnicodeString, utf8ByteLength } from "../../../../src/core/utils/primitives/json.js";
import { snapshotJsonValue } from "../../../../src/core/validation/strict-json.js";

describe("core JSON primitives", () => {
  it("recognizes well-formed Unicode and counts UTF-8 bytes", () => {
    expect(isWellFormedUnicodeString("Majikah 🌏")).toBe(true);
    expect(isWellFormedUnicodeString("\ud800")).toBe(false);
    expect(isWellFormedUnicodeString("\udc00")).toBe(false);
    expect(utf8ByteLength("é")).toBe(2);
    expect(utf8ByteLength("🌏")).toBe(4);
  });

  it("creates safe detached JSON trees with null-prototype objects", () => {
    const input = { nested: { values: [1, "two", null] } };
    const snapshot = snapshotJsonValue(input) as Record<string, unknown>;
    expect(snapshot).toEqual(input);
    expect(Object.getPrototypeOf(snapshot)).toBeNull();
    expect(Object.getPrototypeOf(snapshot.nested)).toBeNull();
    expect(snapshot).not.toBe(input);
    expect(snapshot.nested).not.toBe(input.nested);
  });

  it("rejects sparse arrays, custom prototypes, cycles, symbols, and accessors", () => {
    const sparse = new Array(2);
    const customArray = [1];
    Object.setPrototypeOf(customArray, {});
    const cyclic: { self?: unknown } = {};
    cyclic.self = cyclic;
    const symbol = { value: 1 };
    Object.defineProperty(symbol, Symbol("hidden"), { value: 2, enumerable: true });
    let getterCalls = 0;
    const accessor = Object.defineProperty({}, "value", {
      enumerable: true, get() { getterCalls += 1; return 1; },
    });
    expect(() => snapshotJsonValue(sparse)).toThrow(/dense|accessor/i);
    expect(() => snapshotJsonValue(customArray)).toThrow(/ordinary arrays/);
    expect(() => snapshotJsonValue(cyclic)).toThrow(/cycles/);
    expect(() => snapshotJsonValue(symbol)).toThrow(/symbol/);
    expect(() => snapshotJsonValue(accessor)).toThrow(/own data properties/);
    expect(getterCalls).toBe(0);
    expect(() => snapshotJsonValue(new (class Custom {})())).toThrow(/ordinary or null prototype/);
  });

  it("rejects disallowed and secret-like keys", () => {
    const forbidden = Object.create(null) as Record<string, unknown>;
    Object.defineProperty(forbidden, "constructor", { value: "blocked", enumerable: true });
    expect(() => snapshotJsonValue(forbidden)).toThrow(/disallowed property names/);
    const secret = Object.create(null) as Record<string, unknown>;
    Object.defineProperty(secret, "apiKey", { value: "placeholder", enumerable: true });
    expect(() => snapshotJsonValue(secret)).toThrow(/private or reusable secret material/);
  });

  it("enforces nesting, item, and byte budgets", () => {
    let deeplyNested: unknown = null;
    for (let index = 0; index < 18; index += 1) deeplyNested = [deeplyNested];
    expect(() => snapshotJsonValue(deeplyNested)).toThrow(/nesting limit/);
    const manyItems = Array.from({ length: 100 }, () => Array(200).fill(null));
    expect(() => snapshotJsonValue(manyItems)).toThrow(/item limit/);
    const largeObject = Object.fromEntries(Array.from({ length: 256 }, (_, index) => ["k" + index, "x".repeat(16_384)]));
    expect(() => snapshotJsonValue(largeObject)).toThrow(/size limit/);
  });
});
