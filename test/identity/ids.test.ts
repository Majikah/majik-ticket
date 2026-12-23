import { describe, expect, it } from "vitest";
import {
  CryptoIdentifierProvider,
  UUIDv4Generator,
  parseEventId,
  parseTicketId,
  parseUuidV4,
  parseMajikKeyFingerprint,
} from "../../src/core/identity/ids.js";

describe("UUIDv4 identity", () => {
  it("uses the uuid package's secure default generator", () => {
    const value = new UUIDv4Generator().generate();
    expect(parseUuidV4(value)).toBe(value);
  });

  it("validates canonical MajikKey SHA-256 fingerprints independently from MajikHash", () => {
    const fingerprint = btoa(String.fromCharCode(...new Uint8Array(32).fill(5)));
    expect(parseMajikKeyFingerprint(fingerprint)).toBe(fingerprint);
    expect(() => parseMajikKeyFingerprint("00".repeat(32))).toThrow();
    expect(() => parseMajikKeyFingerprint(btoa("short"))).toThrow();
  });

  it("generates canonical version-4 IDs with the RFC variant", () => {
    const provider = new CryptoIdentifierProvider(
      new UUIDv4Generator(() => new Uint8Array(16).fill(0)),
    );
    const eventId = provider.createEventId();
    const ticketId = provider.createTicketId();

    expect(eventId).toBe("00000000-0000-4000-8000-000000000000");
    expect(ticketId).toBe(eventId);
    expect(parseEventId(eventId)).toBe(eventId);
    expect(parseTicketId(ticketId)).toBe(ticketId);
  });

  it("rejects non-v4 UUIDs, invalid variants, uppercase, and malformed values", () => {
    expect(() => parseUuidV4("00000000-0000-1000-8000-000000000000")).toThrow();
    expect(() => parseUuidV4("00000000-0000-4000-7000-000000000000")).toThrow();
    expect(() => parseUuidV4("00000000-0000-4000-8000-00000000000A")).toThrow();
    expect(() => parseUuidV4("not-a-uuid")).toThrow();
  });

  it("rejects an invalid random-byte provider instead of falling back to weak randomness", () => {
    const generator = new UUIDv4Generator(() => new Uint8Array(8));
    expect(() => generator.generate()).toThrow(/exactly 16 bytes/);
  });

  it("copies provider bytes before applying UUID bits", () => {
    const source = new Uint8Array(16).fill(0);
    const generator = new UUIDv4Generator(() => source);
    generator.generate();
    expect(source[6]).toBe(0);
    expect(source[8]).toBe(0);
  });
});
