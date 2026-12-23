import { describe, expect, it } from "vitest";
import { MajikTicket } from "../../src/core/majik-ticket.js";
import { TicketProtocolRegistry } from "../../src/core/protocol/registry.js";
import { MajikTicketV1Protocol } from "../../src/core/protocol/v1/handler.js";
import {
  UnsupportedProtocolVersionError,
  UnsupportedContainerVersionError,
  ProtocolDetectionError,
} from "../../src/core/errors/errors.js";
import { encodeDeterministicCbor } from "../../src/core/cbor/deterministic-cbor.js";

describe("protocol-aware MajikTicket orchestrator", () => {
  it("auto-detects the exact MJKTIX protocol and container versions", () => {
    const sdk = new MajikTicket();
    expect(sdk.detectProtocol({ format: "MJKTIX", protocolVersion: 1, containerVersion: 1 }))
      .toEqual({ format: "MJKTIX", version: 1, containerVersion: 1 });
  });

  it("detects exact versions from raw deterministic CBOR bytes", () => {
    const sdk = new MajikTicket();
    const header = encodeDeterministicCbor(new Map<number, string | number>([
      [0, "MJKTIX"], [1, 1], [2, 1],
    ]));
    expect(sdk.detectProtocol(header)).toEqual({
      format: "MJKTIX",
      version: 1,
      containerVersion: 1,
    });
  });

  it("does not retry an unsupported protocol version through V1", () => {
    const sdk = new MajikTicket();
    expect(() => sdk.detectProtocol({
      format: "MJKTIX", protocolVersion: 2, containerVersion: 1,
    })).toThrow(UnsupportedProtocolVersionError);
  });

  it("does not reinterpret an unsupported container version as V1", () => {
    const sdk = new MajikTicket();
    expect(() => sdk.detectProtocol({
      format: "MJKTIX", protocolVersion: 1, containerVersion: 2,
    })).toThrow(UnsupportedContainerVersionError);
  });

  it("rejects duplicate exact protocol/container handlers", () => {
    expect(() => new TicketProtocolRegistry([
      new MajikTicketV1Protocol(), new MajikTicketV1Protocol(),
    ])).toThrow();
  });

  it("rejects unknown formats and incomplete headers", () => {
    const sdk = new MajikTicket();
    expect(() => sdk.detectProtocol({
      format: "OTHER", protocolVersion: 1, containerVersion: 1,
    })).toThrow(ProtocolDetectionError);
    expect(() => sdk.detectProtocol({
      format: "MJKTIX", protocolVersion: 1,
    })).toThrow(ProtocolDetectionError);
    expect(() => sdk.detectProtocol(new Uint8Array([0xa0]))).toThrow(ProtocolDetectionError);
  });

  it("requires deterministic CBOR for the default V1 parser", async () => {
    const sdk = new MajikTicket();
    await expect(sdk.parse(new Uint8Array([0xa0]))).rejects.toThrow(ProtocolDetectionError);
  });
});
