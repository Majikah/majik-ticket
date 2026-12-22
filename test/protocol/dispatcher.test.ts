import { describe, expect, it } from "vitest";
import { MajikTicket } from "../../src/majik-ticket.js";
import { TicketProtocolRegistry } from "../../src/protocol/registry.js";
import { MajikTicketV1Protocol } from "../../src/protocol/v1/handler.js";
import { UnsupportedProtocolVersionError, OperationNotImplementedError } from "../../src/errors/errors.js";

describe("protocol-aware MajikTicket orchestrator", () => {
  it("auto-detects the exact declared MJKTIX version", () => {
    const majikTicket = new MajikTicket();
    expect(majikTicket.detectProtocol({ format: "MJKTIX", protocolVersion: 1 }))
      .toEqual({ format: "MJKTIX", version: 1 });
  });

  it("does not retry an unsupported version through V1", () => {
    const majikTicket = new MajikTicket();
    expect(() => majikTicket.detectProtocol({ format: "MJKTIX", protocolVersion: 2 }))
      .toThrow(UnsupportedProtocolVersionError);
  });

  it("does not claim parsing works before the V1 codec exists", async () => {
    const majikTicket = new MajikTicket();
    await expect(majikTicket.parse({ format: "MJKTIX", protocolVersion: 1 }))
      .rejects.toThrow(OperationNotImplementedError);
  });

  it("rejects duplicate protocol handlers rather than replacing a version", () => {
    expect(() => new TicketProtocolRegistry([new MajikTicketV1Protocol(), new MajikTicketV1Protocol()])).toThrow();
  });

  it("rejects unknown format declarations", () => {
    const majikTicket = new MajikTicket();
    expect(() => majikTicket.detectProtocol({ format: "OTHER", protocolVersion: 1 })).toThrow();
  });
});
