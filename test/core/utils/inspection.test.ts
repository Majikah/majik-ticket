import { describe, expect, it } from "vitest";
import { inspectTicket, inspectTicketBytes } from "../../../src/core/utils/inspection.js";
import { encodeDeterministicCbor } from "../../../src/core/cbor/deterministic-cbor.js";
import type { MajikTicketDocument } from "../../../src/core/domain/ticket-document.js";
import type { TicketProtocolHandler } from "../../../src/core/protocol/types.js";

const document = {
  format: "MJKTIX" as const,
  protocolVersion: 7,
  ticketId: "ticket-7",
  authorityId: "authority-7",
  issuerId: "issuer-7",
  profile: { id: "custom:entry", version: 1 },
  validity: { issuedAt: "2026-12-23T00:00:00.000Z", expiresAt: "2027-01-01T00:00:00.000Z" },
  usage: { mode: "single" as const },
  trustState: "unverified" as const,
} as unknown as MajikTicketDocument;

const expectedStructuralFields = {
  format: "MJKTIX",
  protocolVersion: 7,
  ticketId: "ticket-7",
  authorityId: "authority-7",
  issuerId: "issuer-7",
  profile: { id: "custom:entry", version: 1 },
  validity: document.validity,
  usage: document.usage,
  trustState: "unverified",
  verificationStatus: "not_performed",
};

describe("curated structural ticket inspection", () => {
  it("reports document structure as unverified without inventing a container version", () => {
    const result = inspectTicket(document);
    expect(result).toEqual(expectedStructuralFields);
    expect(result).not.toHaveProperty("containerVersion");
  });

  it("includes the container version only when inspecting serialized bytes", async () => {
    const handler: TicketProtocolHandler = {
      format: "MJKTIX",
      version: 7,
      containerVersion: 3,
      parse: (input) => {
        (input as Uint8Array)[0] = 0;
        return document;
      },
      serialize: () => new Uint8Array(),
    };
    const bytes = encodeDeterministicCbor(new Map<number, string | number>([
      [0, "MJKTIX"], [1, 7], [2, 3],
    ]));
    const original = Uint8Array.from(bytes);
    const result = await inspectTicketBytes(bytes, { protocols: [handler] });
    expect(bytes).toEqual(original);
    expect(result).toEqual({ ...expectedStructuralFields, containerVersion: 3 });
    expect(result.trustState).toBe("unverified");
    expect(result.verificationStatus).toBe("not_performed");
  });
});
