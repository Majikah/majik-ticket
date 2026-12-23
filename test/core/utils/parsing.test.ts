import { describe, expect, it } from "vitest";
import { detectTicketProtocol, parseTicket, parseTicketJSON, parseTicketJSONText } from "../../../src/core/utils/parsing.js";
import { encodeDeterministicCbor } from "../../../src/core/cbor/deterministic-cbor.js";
import type { MajikTicketDocument } from "../../../src/core/domain/ticket-document.js";
import type { TicketProtocolHandler } from "../../../src/core/protocol/types.js";
import type { MajikTicketOptions } from "../../../src/core/majik-ticket.js";

const document = {
  format: "MJKTIX",
  protocolVersion: 7,
  ticketId: "ticket-7",
  authorityId: "authority-7",
  issuerId: "issuer-7",
  profile: { id: "custom:entry", version: 1 },
  validity: { issuedAt: "2026-12-23T00:00:00.000Z", expiresAt: "2027-01-01T00:00:00.000Z" },
  usage: { mode: "single" },
  trustState: "unverified",
} as unknown as MajikTicketDocument;

function handler(calls: { parse: number; parseJSON: number }): TicketProtocolHandler {
  return {
    format: "MJKTIX",
    version: 7,
    containerVersion: 3,
    parse() {
      calls.parse += 1;
      return document;
    },
    serialize: () => new Uint8Array([7]),
    parseJSON() {
      calls.parseJSON += 1;
      return document;
    },
  };
}

const options = (selected: TicketProtocolHandler): MajikTicketOptions => ({ protocols: [selected] });
const headerObject = { format: "MJKTIX", protocolVersion: 7, containerVersion: 3 };
const headerBytes = () => encodeDeterministicCbor(new Map<number, string | number>([
  [0, "MJKTIX"], [1, 7], [2, 3],
]));

describe("curated utility parsers", () => {
  it("detects the exact registered protocol/container tuple", () => {
    const selected = handler({ parse: 0, parseJSON: 0 });
    expect(detectTicketProtocol(headerObject, options(selected))).toEqual({
      format: "MJKTIX",
      version: 7,
      containerVersion: 3,
    });
  });

  it("parses binary input through the exact handler", async () => {
    const calls = { parse: 0, parseJSON: 0 };
    const parsed = await parseTicket(headerBytes(), options(handler(calls)));
    expect(parsed).toBe(document);
    expect(calls.parse).toBe(1);
  });

  it("parses JSON objects through the registered handler without a fallback", () => {
    const calls = { parse: 0, parseJSON: 0 };
    expect(parseTicketJSON(headerObject, options(handler(calls)))).toBe(document);
    expect(calls.parseJSON).toBe(1);
  });

  it("parses strict JSON text and forwards parser-specific bounds", () => {
    const calls = { parse: 0, parseJSON: 0 };
    const text = JSON.stringify(headerObject);
    expect(parseTicketJSONText(text, options(handler(calls)))).toBe(document);
    expect(calls.parseJSON).toBe(1);
    expect(() => parseTicketJSONText(text, options(handler(calls)), { maxInputBytes: 1 })).toThrow(/size limit/);
  });

  it("does not retry another handler when the declared protocol is unsupported", () => {
    const selected = handler({ parse: 0, parseJSON: 0 });
    expect(() => parseTicketJSON({ ...headerObject, protocolVersion: 8 }, options(selected))).toThrow();
  });
});
