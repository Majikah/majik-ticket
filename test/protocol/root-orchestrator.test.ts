import { describe, expect, it } from "vitest";
import { MajikTicket } from "../../src/core/majik-ticket.js";
import { MajikTicketIssuer } from "../../src/core/services/issuer.js";
import { MajikTicketVerifier } from "../../src/core/services/verifier.js";
import type { MajikTicketDocument } from "../../src/core/domain/ticket-document.js";
import type { TicketProtocolHandler } from "../../src/core/protocol/types.js";
import { encodeDeterministicCbor } from "../../src/core/cbor/deterministic-cbor.js";

describe("MajikTicket root orchestrator", () => {
  it("exposes the lifecycle façades and default V1 protocol/container", () => {
    const sdk = new MajikTicket();
    expect(sdk.protocols).toEqual([{ format: "MJKTIX", version: 1, containerVersion: 1 }]);
    expect(sdk.issuer).toBeInstanceOf(MajikTicketIssuer);
    expect(sdk.verifier).toBeInstanceOf(MajikTicketVerifier);
    expect(sdk.redeemer).toBeUndefined();
  });

  it("delegates to the exact registered protocol and container version", async () => {
    let parsed = 0;
    const handler: TicketProtocolHandler = {
      format: "MJKTIX",
      version: 7,
      containerVersion: 3,
      parse: () => {
        parsed += 1;
        return {} as MajikTicketDocument;
      },
      serialize: () => new Uint8Array([7]),
    };
    const sdk = new MajikTicket({ protocols: [handler] });
    const header = encodeDeterministicCbor(new Map<number, string | number>([
      [0, "MJKTIX"], [1, 7], [2, 3],
    ]));
    await sdk.parse(header);
    expect(parsed).toBe(1);
    expect(sdk.detectProtocol({ format: "MJKTIX", protocolVersion: 7, containerVersion: 3 }))
      .toEqual({ format: "MJKTIX", version: 7, containerVersion: 3 });
    await expect(sdk.serialize(
      { format: "MJKTIX", protocolVersion: 7 } as MajikTicketDocument,
      3,
    )).resolves.toEqual(new Uint8Array([7]));
  });

  it("requires an explicit container when multiple containers are registered for one protocol", async () => {
    const handler = (containerVersion: number): TicketProtocolHandler => ({
      format: "MJKTIX",
      version: 9,
      containerVersion,
      parse: () => ({} as MajikTicketDocument),
      serialize: () => new Uint8Array([containerVersion]),
    });
    const sdk = new MajikTicket({ protocols: [handler(1), handler(2)] });
    const document = { format: "MJKTIX", protocolVersion: 9 } as MajikTicketDocument;
    await expect(sdk.serialize(document)).rejects.toThrow(/specify a containerVersion/);
    await expect(sdk.serialize(document, 2)).resolves.toEqual(new Uint8Array([2]));
  });

  it("does not invoke accessors while inspecting untrusted protocol headers", () => {
    const sdk = new MajikTicket();
    let invoked = false;
    const input = Object.defineProperty({}, "format", {
      enumerable: true,
      get() { invoked = true; return "MJKTIX"; },
    });
    Object.defineProperty(input, "protocolVersion", { value: 1 });
    Object.defineProperty(input, "containerVersion", { value: 1 });
    expect(() => sdk.detectProtocol(input)).toThrow();
    expect(invoked).toBe(false);
  });

  it("rejects arrays, class instances, and unsafe/malformed version values", () => {
    const sdk = new MajikTicket();
    expect(() => sdk.detectProtocol([])).toThrow();
    expect(() => sdk.detectProtocol(new (class TicketHeader {
      format = "MJKTIX";
      protocolVersion = 1;
      containerVersion = 1;
    })())).toThrow();
    expect(() => sdk.detectProtocol({ format: "MJKTIX", protocolVersion: 0, containerVersion: 1 })).toThrow();
    expect(() => sdk.detectProtocol({ format: "MJKTIX", protocolVersion: 1.5, containerVersion: 1 })).toThrow();
  });
});
