import { describe, expect, it } from "vitest";
import { MajikTicket } from "../../src/majik-ticket.js";
import { MajikTicketIssuer } from "../../src/services/issuer.js";
import { MajikTicketVerifier } from "../../src/services/verifier.js";
import type { MajikTicketDocument } from "../../src/domain/ticket-document.js";
import type { TicketProtocolHandler } from "../../src/protocol/types.js";

describe("MajikTicket root orchestrator", () => {
  it("exposes the lifecycle façades and the default V1 protocol", () => {
    const sdk = new MajikTicket();
    expect(sdk.protocols).toEqual([{ format: "MJKTIX", version: 1 }]);
    expect(sdk.issuer).toBeInstanceOf(MajikTicketIssuer);
    expect(sdk.verifier).toBeInstanceOf(MajikTicketVerifier);
    expect(sdk.redeemer).toBeUndefined();
  });

  it("delegates to the exact registered protocol version", async () => {
    let parsed = 0;
    const handler: TicketProtocolHandler = {
      format: "MJKTIX",
      version: 7,
      parse: () => {
        parsed += 1;
        return {} as MajikTicketDocument;
      },
      serialize: () => new Uint8Array([7]),
    };
    const sdk = new MajikTicket({ protocols: [handler] });
    await sdk.parse({ format: "MJKTIX", protocolVersion: 7 });
    expect(parsed).toBe(1);
    expect(sdk.detectProtocol({ format: "MJKTIX", protocolVersion: 7 }))
      .toEqual({ format: "MJKTIX", version: 7 });
  });

  it("does not invoke accessor properties while inspecting untrusted protocol headers", () => {
    const sdk = new MajikTicket();
    let invoked = false;
    const input = Object.defineProperty({}, "format", {
      enumerable: true,
      get() {
        invoked = true;
        return "MJKTIX";
      },
    });
    Object.defineProperty(input, "protocolVersion", { value: 1 });
    expect(() => sdk.detectProtocol(input)).toThrow();
    expect(invoked).toBe(false);
  });

  it("rejects arrays, class instances, and unsafe/malformed protocol versions", () => {
    const sdk = new MajikTicket();
    expect(() => sdk.detectProtocol([])).toThrow();
    expect(() => sdk.detectProtocol(new (class TicketHeader {
      format = "MJKTIX";
      protocolVersion = 1;
    })())).toThrow();
    expect(() => sdk.detectProtocol({ format: "MJKTIX", protocolVersion: 0 })).toThrow();
    expect(() => sdk.detectProtocol({ format: "MJKTIX", protocolVersion: 1.5 })).toThrow();
  });
});
