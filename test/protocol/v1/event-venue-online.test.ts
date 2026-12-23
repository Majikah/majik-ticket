import { describe, expect, it } from "vitest";
import {
  decodeTicketMetadataCbor,
  encodeTicketMetadataCbor,
  parseTicketMetadataJSON,
  serializeTicketMetadataJSON,
} from "../../../src/core/protocol/v1/metadata-codec.js";
import { validateTicketMetadata } from "../../../src/core/validation/metadata.js";

describe("online event venue metadata", () => {
  const metadata = { name: "Virtual Summit", startsAt: "2027-04-01T09:00:00.000Z", venue: "online" };

  it("accepts the exact online venue literal", () => {
    expect(() => validateTicketMetadata(metadata)).not.toThrow();
  });

  it("continues to accept physical venue address objects", () => {
    expect(() => validateTicketMetadata({
      ...metadata,
      venue: { name: "Convention Center", city: "Makati", countryCode: "PH" },
    })).not.toThrow();
  });

  it("rejects an empty physical venue object", () => {
    expect(() => validateTicketMetadata({ ...metadata, venue: {} })).toThrow();
  });

  it.each(["Online", "ONLINE", "virtual", "https://meet.example.test", []])(
    "rejects unsupported venue value %j",
    (venue) => expect(() => validateTicketMetadata({ ...metadata, venue })).toThrow(),
  );

  it("round-trips online venue metadata through deterministic CBOR", () => {
    const encoded = encodeTicketMetadataCbor(metadata)!;
    expect(encoded.get("venue")).toBe("online");
    expect(decodeTicketMetadataCbor(encoded).venue).toBe("online");
  });

  it("round-trips online venue metadata through JSON inspection", () => {
    const json = serializeTicketMetadataJSON(metadata)!;
    expect(json.venue).toBe("online");
    expect(parseTicketMetadataJSON(json).venue).toBe("online");
  });
});
