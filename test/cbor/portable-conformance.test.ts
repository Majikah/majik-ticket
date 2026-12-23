import { describe, expect, it } from "vitest";
import {
  decodeDeterministicCbor,
  encodeDeterministicCbor,
} from "../../src/core/cbor/deterministic-cbor.js";
import type { DeterministicCborValue } from "../../src/core/cbor/deterministic-cbor.js";

const fromHex = (hex: string): Uint8Array =>
  Uint8Array.from(hex.match(/.{2}/g) ?? [], (pair) => Number.parseInt(pair, 16));

const toHex = (value: Uint8Array): string =>
  Array.from(value, (byte) => byte.toString(16).padStart(2, "0")).join("");

interface IntegerVector {
  readonly name: string;
  readonly value: number;
  readonly expectedHex: string;
}

const integerVectors: readonly IntegerVector[] = [
  { name: "zero", value: 0, expectedHex: "00" },
  { name: "last inline unsigned argument", value: 23, expectedHex: "17" },
  { name: "first one-byte unsigned argument", value: 24, expectedHex: "1818" },
  { name: "last one-byte unsigned argument", value: 255, expectedHex: "18ff" },
  { name: "first two-byte unsigned argument", value: 256, expectedHex: "190100" },
  { name: "last two-byte unsigned argument", value: 65_535, expectedHex: "19ffff" },
  { name: "first four-byte unsigned argument", value: 65_536, expectedHex: "1a00010000" },
  { name: "last four-byte unsigned argument", value: 4_294_967_295, expectedHex: "1affffffff" },
  { name: "first eight-byte unsigned argument", value: 4_294_967_296, expectedHex: "1b0000000100000000" },
  { name: "largest safe unsigned integer", value: Number.MAX_SAFE_INTEGER, expectedHex: "1b001fffffffffffff" },
  { name: "negative one", value: -1, expectedHex: "20" },
  { name: "last inline negative argument", value: -24, expectedHex: "37" },
  { name: "first one-byte negative argument", value: -25, expectedHex: "3818" },
  { name: "last one-byte negative argument", value: -256, expectedHex: "38ff" },
  { name: "first two-byte negative argument", value: -257, expectedHex: "390100" },
  { name: "last two-byte negative argument", value: -65_536, expectedHex: "39ffff" },
  { name: "first four-byte negative argument", value: -65_537, expectedHex: "3a00010000" },
  { name: "last four-byte negative argument", value: -4_294_967_296, expectedHex: "3affffffff" },
  { name: "first eight-byte negative argument", value: -4_294_967_297, expectedHex: "3b0000000100000000" },
  { name: "smallest safe negative integer", value: Number.MIN_SAFE_INTEGER, expectedHex: "3b001ffffffffffffe" },
];

const textVectors = [
  { name: "empty text", value: "", expectedHex: "60" },
  { name: "ASCII text", value: "IETF", expectedHex: "6449455446" },
  { name: "three-byte UTF-8 character", value: "☃", expectedHex: "63e29883" },
  { name: "mixed UTF-8 text", value: "Mañana ☀️", expectedHex: "6e4d61c3b1616e6120e29880efb88f" },
] as const;

describe("portable MJKTIX deterministic-CBOR byte vectors", () => {
  it.each(integerVectors)(
    "encodes and decodes the $name boundary identically",
    ({ value, expectedHex }) => {
      const encoded = encodeDeterministicCbor(value);
      expect(toHex(encoded)).toBe(expectedHex);
      expect(decodeDeterministicCbor(fromHex(expectedHex))).toBe(value);
    },
  );

  it.each(textVectors)(
    "preserves exact UTF-8 bytes for $name",
    ({ value, expectedHex }) => {
      const encoded = encodeDeterministicCbor(value);
      expect(toHex(encoded)).toBe(expectedHex);
      expect(decodeDeterministicCbor(fromHex(expectedHex))).toBe(value);
    },
  );

  it("sorts mixed integer and text map keys by encoded-key byte order", () => {
    const value = new Map<string | number, DeterministicCborValue>([
      [0, "zero"],
      [24, "int"],
      ["", "empty"],
      ["b", 2],
      ["aa", 1],
    ]);
    const expectedHex = "a500647a65726f181863696e746065656d70747961620262616101";

    expect(toHex(encodeDeterministicCbor(value))).toBe(expectedHex);
    expect(decodeDeterministicCbor(fromHex(expectedHex))).toEqual(value);
  });

  it("produces the same fixed bytes when map insertion order changes", () => {
    const entries: readonly (readonly [string | number, DeterministicCborValue])[] = [
      [0, "zero"],
      [24, "int"],
      ["", "empty"],
      ["b", 2],
      ["aa", 1],
    ];
    const first = new Map<string | number, DeterministicCborValue>(entries);
    const second = new Map<string | number, DeterministicCborValue>([...entries].reverse());
    const expectedHex = "a500647a65726f181863696e746065656d70747961620262616101";

    expect(toHex(encodeDeterministicCbor(first))).toBe(expectedHex);
    expect(toHex(encodeDeterministicCbor(second))).toBe(expectedHex);
  });

  it("preserves a nested V1-shaped value with its fixed expected bytes", () => {
    const value = new Map<string | number, DeterministicCborValue>([
      [0, ["MJKTIX", 1, true, null, Uint8Array.of(0, 1, 255)]],
      ["profile", new Map<string, DeterministicCborValue>([
        ["b", 2],
        ["aa", 1],
      ])],
    ]);
    const expectedHex = "a20085664d4a4b54495801f5f6430001ff6770726f66696c65a261620262616101";

    expect(toHex(encodeDeterministicCbor(value))).toBe(expectedHex);
    expect(decodeDeterministicCbor(fromHex(expectedHex))).toEqual(value);
  });
});
