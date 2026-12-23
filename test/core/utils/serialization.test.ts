import { describe, expect, it } from "vitest";
import { serializeTicket, serializeTicketJSON } from "../../../src/core/utils/serialization.js";
import type { MajikTicketDocument } from "../../../src/core/domain/ticket-document.js";
import type { TicketProtocolHandler } from "../../../src/core/protocol/types.js";
import type { MajikTicketOptions } from "../../../src/core/majik-ticket.js";

const document = { format: "MJKTIX", protocolVersion: 7 } as MajikTicketDocument;
const options = (handler: TicketProtocolHandler): MajikTicketOptions => ({ protocols: [handler] });

describe("curated utility serializers", () => {
  it("delegates binary serialization to the selected protocol handler", async () => {
    let calls = 0;
    const handler: TicketProtocolHandler = {
      format: "MJKTIX",
      version: 7,
      containerVersion: 3,
      parse: () => document,
      serialize: () => {
        calls += 1;
        return Uint8Array.of(7, 3);
      },
    };

    await expect(serializeTicket(document, options(handler))).resolves.toEqual(Uint8Array.of(7, 3));
    expect(calls).toBe(1);
  });

  it("delegates JSON inspection serialization to the selected protocol handler", () => {
    const expected = { format: "MJKTIX", protocolVersion: 7, containerVersion: 3 };
    let calls = 0;
    const handler: TicketProtocolHandler = {
      format: "MJKTIX",
      version: 7,
      containerVersion: 3,
      parse: () => document,
      serialize: () => new Uint8Array(),
      serializeJSON: () => {
        calls += 1;
        return expected;
      },
    };

    expect(serializeTicketJSON(document, options(handler))).toBe(expected);
    expect(calls).toBe(1);
  });
});
