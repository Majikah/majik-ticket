import { describe, expect, it } from "vitest";
import { KeyId } from "@majikah/majik-key";
import { HASH_ALGORITHM_ID, MajikHash } from "@majikah/majik-signature";
import type { TicketDocumentData } from "../../../src/core/domain/types.js";
import {
  parseAuthorityId,
  parseAuthorityKeyId,
  parseEventId,
  parseIssuerId,
  parseSignerId,
  parseTicketId,
} from "../../../src/core/identity/ids.js";
import { buildCanonicalTicketPayloadBytes } from "../../../src/core/protocol/v1/wire.js";
import { decodeDeterministicCbor } from "../../../src/core/cbor/deterministic-cbor.js";

const entitledDocument = (): TicketDocumentData<"event-entry", never> => ({
  format: "MJKTIX",
  protocolVersion: 1,
  ticketId: parseTicketId("123e4567-e89b-42d3-a456-426614174010"),
  authorityId: parseAuthorityId("authority-entitlements"),
  issuerId: parseIssuerId("issuer-entitlements"),
  profile: { id: "event-entry", version: 1 },
  profileData: {
    eventId: parseEventId("123e4567-e89b-42d3-a456-426614174011"),
    scheduleRevisionAtIssue: 4,
    attendanceMode: "hybrid",
    access: { mode: "dates", timeZone: "Asia/Manila", dates: ["2027-04-01", "2027-04-02"] },
    partySize: 2,
    seatAssignments: ["B-01", "B-02"],
    inclusions: [{
      inclusionId: "meal",
      itemRef: "catalog:meal",
      quantity: 2,
      source: { mode: "included" },
      redemption: { mode: "per-date", dates: ["2027-04-01"] },
    }],
  },
  validity: { issuedAt: "2026-12-22T08:00:00.000Z", expiresAt: "2027-04-02T23:59:59.999Z" },
  usage: { mode: "single" },
  signingPolicy: {
    authoritySignerId: parseSignerId("authority-signer"),
    issuerSignerId: parseSignerId("issuer-signer"),
    authorityKeyId: parseAuthorityKeyId("authority-key"),
    issuerKeyId: parseAuthorityKeyId("issuer-key"),
    roster: { version: "roster-entitlements", digest: MajikHash.digest("roster-entitlements", HASH_ALGORITHM_ID.SHA3_512) },
    requiredAlgorithms: [KeyId.ED25519, KeyId.ML_DSA_87],
    staff: { mode: "none" },
  },
  holderPolicy: { mode: "bearer", acceptance: "none" },
  extensions: [],
  transferPolicy: { mode: "non-transferable" },
});

describe("event-entry@1 entitlement profile mapping", () => {
  it("keeps eventId UUID bytes and deterministically encodes nested entitlements", () => {
    const transcript = buildCanonicalTicketPayloadBytes(entitledDocument());
    const prefix = new Uint8Array([...new TextEncoder().encode("MajikTicket/MJKTIX/V1/payload"), 0]);
    const payload = decodeDeterministicCbor(transcript.slice(prefix.length)) as Map<number, unknown>;
    const profileData = payload.get(10) as Map<string, unknown>;
    expect(profileData.get("eventId")).toBeInstanceOf(Uint8Array);
    expect(profileData.get("attendanceMode")).toBe("hybrid");
    expect(profileData.get("partySize")).toBe(2);
    expect(profileData.get("access")).toBeInstanceOf(Map);
    expect(profileData.get("inclusions")).toHaveLength(1);
  });
});
