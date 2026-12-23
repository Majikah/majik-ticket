import { describe, expect, it } from "vitest";
import { concatBytes, copyBytes } from "../../../../src/core/utils/primitives/bytes.js";

describe("core byte primitives", () => {
  it("concatenates byte sequences into a detached result", () => {
    const prefix = Uint8Array.of(1, 2), suffix = Uint8Array.of(3, 4);
    const output = concatBytes(prefix, suffix);
    expect(output).toEqual(Uint8Array.of(1, 2, 3, 4));
    output[0] = 9;
    expect(prefix).toEqual(Uint8Array.of(1, 2));
    expect(suffix).toEqual(Uint8Array.of(3, 4));
  });

  it("copies only the visible Uint8Array view and clones ArrayBuffers", () => {
    const backing = Uint8Array.of(0, 1, 2, 3);
    const viewCopy = copyBytes(backing.subarray(1, 3));
    const buffer = new Uint8Array([4, 5]).buffer;
    const bufferCopy = copyBytes(buffer);
    expect(viewCopy).toEqual(Uint8Array.of(1, 2));
    expect(bufferCopy).toEqual(Uint8Array.of(4, 5));
    backing[1] = 9;
    new Uint8Array(buffer)[0] = 9;
    expect(viewCopy).toEqual(Uint8Array.of(1, 2));
    expect(bufferCopy).toEqual(Uint8Array.of(4, 5));
  });

  it("handles empty inputs", () => {
    expect(concatBytes(new Uint8Array(), Uint8Array.of(1))).toEqual(Uint8Array.of(1));
    expect(copyBytes(new Uint8Array())).toEqual(new Uint8Array());
    expect(copyBytes(new ArrayBuffer(0))).toEqual(new Uint8Array());
  });
});
