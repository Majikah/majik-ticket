import { describe, expect, it } from "vitest";
import {
  DEFAULT_DETERMINISTIC_CBOR_LIMITS,
  MJKTIX_V1_CBOR_HARD_LIMITS,
  decodeDeterministicCbor,
  encodeDeterministicCbor,
} from "../../src/core/cbor/index.js";
import { MAJIK_TICKET_ERROR, MajikTicketError } from "../../src/core/errors/errors.js";
import type { DeterministicCborValue } from "../../src/core/cbor/deterministic-cbor.js";

const bytes = (...values: number[]): Uint8Array => Uint8Array.from(values);

describe("deterministic CBOR encoding", () => {
  it("encodes scalar values using shortest-form representations", () => {
    expect(encodeDeterministicCbor(0)).toEqual(bytes(0x00));
    expect(encodeDeterministicCbor(23)).toEqual(bytes(0x17));
    expect(encodeDeterministicCbor(24)).toEqual(bytes(0x18, 0x18));
    expect(encodeDeterministicCbor(-1)).toEqual(bytes(0x20));
    expect(encodeDeterministicCbor(-25)).toEqual(bytes(0x38, 0x18));
    expect(encodeDeterministicCbor(false)).toEqual(bytes(0xf4));
    expect(encodeDeterministicCbor(true)).toEqual(bytes(0xf5));
    expect(encodeDeterministicCbor(null)).toEqual(bytes(0xf6));
  });

  it("encodes strings, byte strings, arrays, and fixed integer-key maps", () => {
    expect(encodeDeterministicCbor("a")).toEqual(bytes(0x61, 0x61));
    expect(encodeDeterministicCbor(bytes(1, 2))).toEqual(bytes(0x42, 0x01, 0x02));
    expect(encodeDeterministicCbor([1, "a"])).toEqual(bytes(0x82, 0x01, 0x61, 0x61));
    expect(encodeDeterministicCbor(new Map([[0, "a"], [1, "b"]]))).toEqual(
      bytes(0xa2, 0x00, 0x61, 0x61, 0x01, 0x61, 0x62),
    );
  });

  it("sorts dynamic text keys by bytewise lexicographic encoded-key order", () => {
    const value = new Map<string, DeterministicCborValue>([["aa", 1], ["b", 2]]);
    expect(encodeDeterministicCbor(value)).toEqual(
      bytes(0xa2, 0x61, 0x62, 0x02, 0x62, 0x61, 0x61, 0x01),
    );
  });

  it("uses core deterministic byte order for mixed integer and text keys", () => {
    const value = new Map<string | number, DeterministicCborValue>([
      [24, "int"],
      ["", "text"],
    ]);
    expect(encodeDeterministicCbor(value)).toEqual(
      bytes(0xa2, 0x18, 0x18, 0x63, 0x69, 0x6e, 0x74, 0x60, 0x64, 0x74, 0x65, 0x78, 0x74),
    );
  });

  it("produces identical bytes regardless of map insertion order", () => {
    const first = new Map<string | number, DeterministicCborValue>([
      [10, "ten"], ["z", 1], [1, "one"], ["a", 2],
    ]);
    const second = new Map<string | number, DeterministicCborValue>([
      ["a", 2], [1, "one"], ["z", 1], [10, "ten"],
    ]);
    expect(encodeDeterministicCbor(first)).toEqual(encodeDeterministicCbor(second));
  });

  it("rejects floats, unsafe integers, BigInt, and unsupported values", () => {
    expect(() => encodeDeterministicCbor(1.5)).toThrow();
    expect(() => encodeDeterministicCbor(Number.MAX_SAFE_INTEGER + 1)).toThrow();
    expect(() => encodeDeterministicCbor(1n as unknown as number)).toThrow();
    expect(() => encodeDeterministicCbor({ value: 1 } as unknown as DeterministicCborValue)).toThrow();
  });

  it("rejects sparse arrays, accessors, and extra properties without invoking getters", () => {
    const sparse = new Array(1);
    expect(() => encodeDeterministicCbor(sparse as unknown as DeterministicCborValue)).toThrow();
    let invoked = false;
    const accessor: unknown[] = [];
    Object.defineProperty(accessor, "0", {
      enumerable: true,
      get() {
        invoked = true;
        return 1;
      },
    });
    accessor.length = 1;
    expect(() => encodeDeterministicCbor(accessor as unknown as DeterministicCborValue)).toThrow();
    expect(invoked).toBe(false);
    const extra = [1] as unknown[] & { extra?: number };
    extra.extra = 2;
    expect(() => encodeDeterministicCbor(extra as unknown as DeterministicCborValue)).toThrow();
  });

  it("rejects negative, fractional, and BigInt map keys", () => {
    expect(() => encodeDeterministicCbor(new Map([[-1, "x"]]) as never)).toThrow();
    expect(() => encodeDeterministicCbor(new Map([[1.5, "x"]]) as never)).toThrow();
    expect(() => encodeDeterministicCbor(new Map([[1n, "x"]]) as never)).toThrow();
  });

  it("enforces depth, collection, text, byte-string, item, and document limits", () => {
    expect(() => encodeDeterministicCbor([[1]], { maxDepth: 1 })).toThrow();
    expect(() => encodeDeterministicCbor([1, 2], { maxCollectionEntries: 1 })).toThrow();
    expect(() => encodeDeterministicCbor("abc", { maxTextBytes: 2 })).toThrow();
    expect(() => encodeDeterministicCbor(bytes(1, 2), { maxByteStringBytes: 1 })).toThrow();
    expect(() => encodeDeterministicCbor([1, 2], { maxItems: 2 })).toThrow();
    expect(() => encodeDeterministicCbor("a", { maxBytes: 1 })).toThrow();
  });

  it("does not permit application limits above protocol hard ceilings", () => {
    expect(() => encodeDeterministicCbor(1, {
      maxDepth: MJKTIX_V1_CBOR_HARD_LIMITS.maxDepth + 1,
    })).toThrow();
    expect(DEFAULT_DETERMINISTIC_CBOR_LIMITS.maxBytes).toBe(4_194_304);
  });
});

describe("deterministic CBOR decoding", () => {
  it("round-trips nested maps, arrays, strings, integers, and byte strings", () => {
    const value = new Map<string | number, DeterministicCborValue>([
      [0, new Map<string, DeterministicCborValue>([["name", "MajikTicket"]])],
      ["bytes", bytes(0, 1, 255)],
      ["flags", [true, false, null, -1, 24]],
    ]);
    expect(decodeDeterministicCbor(encodeDeterministicCbor(value))).toEqual(value);
  });

  it("accepts empty maps and arrays", () => {
    expect(decodeDeterministicCbor(bytes(0xa0))).toEqual(new Map());
    expect(decodeDeterministicCbor(bytes(0x80))).toEqual([]);
  });

  it("rejects duplicate map keys before object conversion", () => {
    const duplicate = bytes(0xa2, 0x01, 0x00, 0x01, 0x01);
    expect(() => decodeDeterministicCbor(duplicate)).toThrow(
      expect.objectContaining({ code: MAJIK_TICKET_ERROR.INVALID_CBOR }),
    );
  });

  it("rejects map keys outside deterministic encoded-key order", () => {
    expect(() => decodeDeterministicCbor(bytes(0xa2, 0x01, 0x00, 0x00, 0x01))).toThrow();
    expect(() => decodeDeterministicCbor(bytes(0xa2, 0x62, 0x61, 0x61, 0x01, 0x61, 0x62, 0x02))).toThrow();
  });

  it("rejects non-shortest integer and text-length encodings", () => {
    expect(() => decodeDeterministicCbor(bytes(0x18, 0x01))).toThrow();
    expect(() => decodeDeterministicCbor(bytes(0x78, 0x01, 0x61))).toThrow();
  });

  it("rejects indefinite lengths, tags, floats, and unsupported simple values", () => {
    expect(() => decodeDeterministicCbor(bytes(0x9f, 0x00, 0xff))).toThrow();
    expect(() => decodeDeterministicCbor(bytes(0xc0, 0x00))).toThrow();
    expect(() => decodeDeterministicCbor(bytes(0xf9, 0x3e, 0x00))).toThrow();
    expect(() => decodeDeterministicCbor(bytes(0xf7))).toThrow();
  });

  it("rejects invalid UTF-8, non-integer map keys, and trailing bytes", () => {
    expect(() => decodeDeterministicCbor(bytes(0x61, 0xff))).toThrow();
    expect(() => decodeDeterministicCbor(bytes(0xa1, 0x20, 0x00))).toThrow();
    expect(() => decodeDeterministicCbor(bytes(0xa1, 0x41, 0x01, 0x00))).toThrow();
    expect(() => decodeDeterministicCbor(bytes(0x00, 0x00))).toThrow();
  });

  it("enforces parser limits before materializing oversized values", () => {
    expect(() => decodeDeterministicCbor(bytes(0x61, 0x61), { maxBytes: 1 })).toThrow(
      expect.objectContaining({ code: MAJIK_TICKET_ERROR.INPUT_LIMIT_EXCEEDED }),
    );
    expect(() => decodeDeterministicCbor(bytes(0x82, 0x00, 0x01), { maxCollectionEntries: 1 })).toThrow();
    expect(() => decodeDeterministicCbor(bytes(0x62, 0x61, 0x62), { maxTextBytes: 1 })).toThrow();
    expect(() => decodeDeterministicCbor(bytes(0x42, 0x01, 0x02), { maxByteStringBytes: 1 })).toThrow();
    expect(() => decodeDeterministicCbor(bytes(0x82, 0x00, 0x01), { maxItems: 2 })).toThrow();
    expect(() => decodeDeterministicCbor(bytes(0x81, 0x00), { maxDepth: 0 })).toThrow();
  });

  it("rejects empty input and non-byte arguments", () => {
    expect(() => decodeDeterministicCbor(bytes())).toThrow();
    expect(() => decodeDeterministicCbor("not bytes" as unknown as Uint8Array)).toThrow();
  });

  it("handles a deterministic malformed-input mutation corpus with bounded typed failures", () => {
    let state = 0x6d2b79f5;
    const nextByte = (): number => {
      state = (Math.imul(state ^ (state >>> 15), 1 | state) + 0x6d2b79f5) | 0;
      state ^= state + Math.imul(state ^ (state >>> 7), 61 | state);
      return (state ^ (state >>> 14)) & 0xff;
    };

    for (let sample = 0; sample < 256; sample += 1) {
      const length = 1 + (nextByte() % 96);
      const candidate = new Uint8Array(length);
      for (let index = 0; index < length; index += 1) candidate[index] = nextByte();

      try {
        const decoded = decodeDeterministicCbor(candidate);
        expect(encodeDeterministicCbor(decoded)).toEqual(candidate);
      } catch (error) {
        expect(error).toBeInstanceOf(MajikTicketError);
      }
    }
  });

});
