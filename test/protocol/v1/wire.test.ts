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

  it("rejects cyclic profile claims rather than recursing indefinitely", () => {
    const input = data();
    const cyclic: Record<string, unknown> = {};
    cyclic.self = cyclic;
    expect(() => buildCanonicalTicketPayloadBytes({
      ...input,
      profileData: {
        ...input.profileData,
        custom: cyclic,
      },
    } as unknown as TicketDocumentData)).toThrow(/cycles/);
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
