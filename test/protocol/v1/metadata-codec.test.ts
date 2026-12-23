import { describe, expect, it } from "vitest";
import { MajikMoney } from "@thezelijah/majik-money";
import {
  decodeTicketMetadataCbor,
  encodeTicketMetadataCbor,
  parseTicketMetadataJSON,
  serializeTicketMetadataJSON,
} from "../../../src/core/protocol/v1/metadata-codec.js";
import { validateTicketMetadata } from "../../../src/core/validation/metadata.js";

const pngSignature = Uint8Array.of(0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a);

const eventMetadata = () => ({
  name: "Majik Dev Summit",
  startsAt: "2027-04-01T09:00:00.000Z",
  endsAt: "2027-04-01T18:00:00.000Z",
  timeZone: "Asia/Manila",
  color: "#EA7F05",
  price: MajikMoney.fromMinor("125000", "PHP"),
  venue: {
    name: "Convention Center",
    city: "Makati",
    country: "Philippines",
    countryCode: "PH",
    latitude: 14.5547,
    longitude: 121.0244,
  },
  image: {
    type: "binary" as const,
    mediaType: "image/png" as const,
    data: pngSignature,
  },
  displayReference: "General Admission",
  websiteUrl: "https://example.test/events/majik-dev-summit",
  metadataRefreshUrl: "https://metadata.example.test/events/majik-dev-summit",
  description: "A developer conference.",
  organizer: { name: "Majikah" },
  track: "Cryptographic Infrastructure",
});

describe("MJKTIX V1 typed metadata validation and codecs", () => {
  it("round-trips MajikMoney as exact minor units and currency in CBOR", () => {
    const metadata = {
      price: MajikMoney.fromMinor("125000", "PHP"),
    };
    const encoded = encodeTicketMetadataCbor(metadata)!;
    const decoded = decodeTicketMetadataCbor(encoded);
    expect(decoded.price).toBeInstanceOf(MajikMoney);
    expect((decoded.price as MajikMoney).toJSON()).toEqual({
      __type: "MajikMoney",
      amount: "125000",
      currency: "PHP",
    });
  });

  it("encodes binary event images as CBOR byte strings and retains the binary variant", () => {
    const metadata = eventMetadata();
    const encoded = encodeTicketMetadataCbor(metadata)!;
    const image = encoded.get("image") as Map<string, unknown>;
    expect(image.get("type")).toBe("binary");
    expect(image.get("data")).toEqual(pngSignature);
    expect(image.get("data")).toBeInstanceOf(Uint8Array);

    const decoded = decodeTicketMetadataCbor(encoded);
    expect(decoded.image).toEqual({
      type: "binary",
      mediaType: "image/png",
      data: pngSignature,
    });
    expect((decoded.price as MajikMoney).toJSON().amount).toBe("125000");
    expect((decoded.venue as { latitude: number }).latitude).toBe(14.5547);
  });

  it("projects binary images to Base64 in JSON and preserves the exact price and venue coordinates", () => {
    const metadata = eventMetadata();
    const json = serializeTicketMetadataJSON(metadata)!;
    expect(json.image).toEqual({
      type: "base64",
      mediaType: "image/png",
      data: "iVBORw0KGgo=",
    });
    expect((json.venue as Record<string, unknown>).latitude).toBe("14.5547");
    expect((json.price as Record<string, unknown>)).toEqual({
      __type: "MajikMoney",
      amount: "125000",
      currency: "PHP",
    });

    const decoded = parseTicketMetadataJSON(json);
    expect(decoded.image).toEqual(json.image);
    expect((decoded.price as MajikMoney).toJSON().amount).toBe("125000");
    expect((decoded.venue as { latitude: number }).latitude).toBe(14.5547);
  });

  it("supports tagged generic byte arrays in the JSON inspection representation", () => {
    const original = { attachment: Uint8Array.of(1, 2, 3) };
    const json = serializeTicketMetadataJSON(original)!;
    expect(json.attachment).toEqual({
      __type: "MajikTicketBytes",
      data: "AQID",
    });
    expect(decodeTicketMetadataCbor(encodeTicketMetadataCbor(original)!).attachment)
      .toEqual(Uint8Array.of(1, 2, 3));
    expect(parseTicketMetadataJSON(json).attachment).toEqual(Uint8Array.of(1, 2, 3));
  });

  it("preserves nested custom maps whose keys resemble reserved event fields", () => {
    const original = {
      custom: {
        venue: { label: "Sponsor lounge", latitude: "upper floor" },
        image: { kind: "badge", label: "VIP" },
      },
    };
    const cbor = decodeTicketMetadataCbor(encodeTicketMetadataCbor(original)!);
    expect(cbor).toEqual(original);
    const json = serializeTicketMetadataJSON(original)!;
    expect(parseTicketMetadataJSON(json)).toEqual(original);
  });

  it("rejects malformed event timestamps, floating values, untrusted image formats, and noncanonical Base64", () => {
    expect(() => validateTicketMetadata({
      name: "Event",
      startsAt: "2027-04-01T09:00:00Z",
    })).toThrow(/exactly three millisecond digits/);

    expect(() => validateTicketMetadata({
      name: "Event",
      startsAt: "2027-04-01T09:00:00.000Z",
      custom: 1.25,
    })).toThrow(/safe integers/);

    expect(() => validateTicketMetadata({
      image: { type: "binary", mediaType: "image/png", data: Uint8Array.of(1, 2, 3) },
    })).toThrow(/do not match/);

    expect(() => parseTicketMetadataJSON({
      image: { type: "base64", mediaType: "image/png", data: "not base64" },
    })).toThrow(/canonical padded Base64/);
    expect(() => parseTicketMetadataJSON({
      image: { type: "base64", mediaType: "image/png", data: "AB==" },
    })).toThrow(/canonical Base64 padding bits/);
  });

  it("rejects user objects that collide with reserved serialization tags", () => {
    expect(() => validateTicketMetadata({
      __type: "MajikMoney",
      amount: "100",
      currency: "PHP",
    })).toThrow(/metadata root cannot use a reserved/);

    expect(() => validateTicketMetadata({
      custom: {
        __type: "MajikTicketBytes",
        data: "AQID",
      },
    })).toThrow(/reserved metadata serialization tag/);
  });

  it("requires canonical decimal-text coordinates in JSON and CBOR input", () => {
    expect(() => parseTicketMetadataJSON({
      venue: { latitude: 14, longitude: 121 },
    })).toThrow(/canonical decimal string/);
  });

  it("requires venue coordinates as a pair and bounds their precision", () => {
    expect(() => validateTicketMetadata({
      name: "Event",
      startsAt: "2027-04-01T09:00:00.000Z",
      venue: { latitude: 14.5 },
    })).toThrow(/supplied together/);

    expect(() => validateTicketMetadata({
      name: "Event",
      startsAt: "2027-04-01T09:00:00.000Z",
      venue: { latitude: 14.12345678, longitude: 121 },
    })).toThrow(/seven decimal places/);
  });

  it("enforces the immutable 64 KiB V1 metadata ceiling", () => {
    expect(() => encodeTicketMetadataCbor({
      attachment: new Uint8Array(65_530),
    })).toThrow(/64 KiB V1 limit/);
  });
});
