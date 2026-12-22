import { describe, expect, it } from "vitest";
import { HASH_ALGORITHM_ID, MajikHash } from "@majikah/majik-signature";
import {
  parseAuthorityId, parseAuthorityKeyId, parseEventId, parseIssuerId,
  parseSignerId, parseTicketId,
} from "../../../src/identity/ids.js";
import type { TicketDocumentData } from "../../../src/domain/types.js";
import {
  buildCanonicalTicketPayloadBytes, buildCanonicalTicketPayloadDigest,
  parseMajikTicketV1, serializeMajikTicketV1,
} from "../../../src/protocol/v1/wire.js";
import { decodeDeterministicCbor, encodeDeterministicCbor } from "../../../src/cbor/deterministic-cbor.js";
import { MAJIK_TICKET_ERROR } from "../../../src/errors/errors.js";

const data = (): TicketDocumentData<"event-entry"> => ({
  format: "MJKTIX",
  protocolVersion: 1,
  ticketId: parseTicketId("123e4567-e89b-42d3-a456-426614174000"),
  authorityId: parseAuthorityId("authority-1"),
  issuerId: parseIssuerId("issuer-1"),
  profile: { id: "event-entry", version: 1 },
  profileData: {
    eventId: parseEventId("123e4567-e89b-42d3-a456-426614174001"),
    scheduleRevisionAtIssue: 3,
  },
  validity: { issuedAt: "2027-04-01T08:00:00.000Z", expiresAt: "2027-04-01T18:00:00.000Z" },
  usage: { mode: "single" },
  signingPolicy: {
    authoritySignerId: parseSignerId("event-owner"),
    issuerSignerId: parseSignerId("box-office"),
    authorityKeyId: parseAuthorityKeyId("authority-key"),
    issuerKeyId: parseAuthorityKeyId("issuer-key"),
    roster: { version: "roster-v1", digest: MajikHash.digest("roster", HASH_ALGORITHM_ID.SHA3_512) },
    requiredAlgorithms: ["classic:ed25519", "pq:ml-dsa-87"],
    staff: { mode: "none" },
  },
  holderPolicy: { mode: "bearer", acceptance: "none" },
  extensions: [],
  transferPolicy: { mode: "non-transferable" },
  metadata: { label: "Admission", counter: 4 },
});

describe("MJKTIX V1 wire mapping", () => {

  it("matches the canonical payload golden vector", () => {
    const input = data();
    const transcript = buildCanonicalTicketPayloadBytes(input);
    const prefixLength = new TextEncoder().encode("MajikTicket/MJKTIX/V1/payload").byteLength + 1;
    const payload = transcript.slice(prefixLength);
    const hex = (bytes: Uint8Array) =>
      Array.from(bytes, (byte) => byte.toString(16).padStart(2, "0")).join("");

    expect(hex(payload)).toBe(
      "ad006e4d4a4b5449582d5041594c4f414401010250123e4567e89b42d3a456426614174000036b617574686f726974792d3104686973737565722d3105a3006b6576656e742d656e747279010102f506a2007818323032372d30342d30315430383a30303a30302e3030305a027818323032372d30342d30315431383a30303a30302e3030305a07a1006673696e676c6508a8006b6576656e742d6f776e6572016a626f782d6f6666696365026d617574686f726974792d6b6579036a6973737565722d6b65790469726f737465722d763105a263616c676d686173683a736861332d35313264686173685840e6ae7699a71f8472fb3689d9929fb53b115c1c2f243d813f0fe4045136a52d066a3564a312016c98fe9be9c98f8206eec55706c2ad7acfe02d08e68219423e4c06826f636c61737369633a656432353531396c70713a6d6c2d6473612d383707a100646e6f6e6509a2006662656172657201646e6f6e650aa2676576656e74496450123e4567e89b42d3a456426614174001777363686564756c655265766973696f6e41744973737565030b800ca100706e6f6e2d7472616e7366657261626c65",
    );
    expect(buildCanonicalTicketPayloadDigest(input).toJSON().hash).toBe(
      "b8b6d2b8d47e3491eabd9ac492becd59a16568bf64aca8245fc53d769b8b036ca3649256e6856085914efd91a60587e1328be62e74fcd449a458b7c7ac4df707",
    );
  });

  it("builds the canonical domain-separated payload transcript and digest", () => {
    const input = data();
    const bytes = buildCanonicalTicketPayloadBytes(input);
    const prefix = new Uint8Array([...new TextEncoder().encode("MajikTicket/MJKTIX/V1/payload"), 0]);
    expect(bytes.slice(0, prefix.length)).toEqual(prefix);
    const payload = decodeDeterministicCbor(bytes.slice(prefix.length)) as Map<number, unknown>;
    expect(payload.get(0)).toBe("MJKTIX-PAYLOAD");
    expect(payload.get(1)).toBe(1);
    expect(payload.get(2)).toEqual(Uint8Array.from([
      0x12,0x3e,0x45,0x67,0xe8,0x9b,0x42,0xd3,0xa4,0x56,0x42,0x66,0x14,0x17,0x40,0x00,
    ]));
    expect(buildCanonicalTicketPayloadDigest(input).equals(
      MajikHash.digest(bytes, HASH_ALGORITHM_ID.SHA3_512),
    )).toBe(true);
  });

  it("encodes the event profile UUID as bytes and canonically orders profile claims", () => {
    const bytes = buildCanonicalTicketPayloadBytes(data());
    const prefix = new Uint8Array([...new TextEncoder().encode("MajikTicket/MJKTIX/V1/payload"), 0]);
    const payload = decodeDeterministicCbor(bytes.slice(prefix.length)) as Map<number, unknown>;
    const profileData = payload.get(10) as Map<string, unknown>;
    expect(profileData.get("eventId")).toBeInstanceOf(Uint8Array);
    expect([...profileData.keys()]).toEqual(["eventId", "scheduleRevisionAtIssue"]);
  });

  it("omits undefined optional profile claims from the canonical wire payload", () => {
    const input = data();
    const profileData = {
      ...input.profileData,
      admissionClass: undefined,
    };
    const bytes = buildCanonicalTicketPayloadBytes({
      ...input,
      profileData,
    } as unknown as TicketDocumentData);
    const prefix = new Uint8Array([...new TextEncoder().encode("MajikTicket/MJKTIX/V1/payload"), 0]);
    const payload = decodeDeterministicCbor(bytes.slice(prefix.length)) as Map<number, unknown>;
    const claims = payload.get(10) as Map<string, unknown>;
    expect(claims.has("admissionClass")).toBe(false);
  });

  it("rejects cyclic extension JSON values rather than recursing indefinitely", () => {
    const input = data();
    const cyclic: Record<string, unknown> = {};
    cyclic.self = cyclic;
    expect(() => buildCanonicalTicketPayloadBytes({
      ...input,
      extensions: [{
        namespace: "test",
        name: "cyclic-value",
        critical: false,
        value: cyclic as never,
      }],
    })).toThrow(/cycles/);
  });


  it("rejects duplicate keys, non-shortest encodings, and trailing CBOR at the ticket boundary", () => {
    const duplicateOuterKey = Uint8Array.of(0xa2, 0x00, 0x00, 0x00, 0x00);
    expect(() => parseMajikTicketV1(duplicateOuterKey)).toThrow(
      expect.objectContaining({ code: MAJIK_TICKET_ERROR.INVALID_CBOR }),
    );

    const nonShortest = Uint8Array.of(0xa1, 0x00, 0x18, 0x01);
    expect(() => parseMajikTicketV1(nonShortest)).toThrow(
      expect.objectContaining({ code: MAJIK_TICKET_ERROR.INVALID_CBOR }),
    );

    const header = encodeDeterministicCbor(new Map<number, unknown>([
      [0, "MJKTIX"], [1, 1], [2, 1],
    ]) as never);
    const trailing = new Uint8Array(header.byteLength + 1);
    trailing.set(header);
    trailing[trailing.byteLength - 1] = 0;
    expect(() => parseMajikTicketV1(trailing)).toThrow(
      expect.objectContaining({ code: MAJIK_TICKET_ERROR.INVALID_CBOR }),
    );
  });

  it("rejects unknown outer fields before interpreting the payload", () => {
    const unknownOuterField = encodeDeterministicCbor(new Map<number, unknown>([
      [0, "MJKTIX"],
      [1, 1],
      [2, 1],
      [3, new Map()],
      [4, new Map()],
      [6, true],
    ]) as never);
    expect(() => parseMajikTicketV1(unknownOuterField)).toThrow(
      expect.objectContaining({ code: MAJIK_TICKET_ERROR.INVALID_CBOR }),
    );
  });

  it("requires a complete proof bundle before writing a finalized .mjktix document", () => {
    expect(() => serializeMajikTicketV1(data())).toThrow(
      expect.objectContaining({ code: MAJIK_TICKET_ERROR.MISSING_REQUIRED_SIGNATURE }),
    );
  });

  it("rejects unsupported protocol/container versions without fallback", () => {
    const protocolV2 = encodeDeterministicCbor(new Map<number, unknown>([
      [0, "MJKTIX"], [1, 2], [2, 1], [3, new Map()], [4, new Map()],
    ]) as never);
    expect(() => parseMajikTicketV1(protocolV2)).toThrow(
      expect.objectContaining({ code: MAJIK_TICKET_ERROR.UNSUPPORTED_PROTOCOL_VERSION }),
    );
    const containerV2 = encodeDeterministicCbor(new Map<number, unknown>([
      [0, "MJKTIX"], [1, 1], [2, 2], [3, new Map()], [4, new Map()],
    ]) as never);
    expect(() => parseMajikTicketV1(containerV2)).toThrow(
      expect.objectContaining({ code: MAJIK_TICKET_ERROR.UNSUPPORTED_CONTAINER_VERSION }),
    );
  });
});
