import { HASH_ALGORITHM_ID, MajikHash } from "@majikah/majik-signature";
import { describe, expect, it } from "vitest";
import { decodeDeterministicCbor } from "../../src/core/cbor/deterministic-cbor.js";
import { parseAuthorityId, parseAuthorityKeyId, parseEventId, parseIssuerId, parseSignerId } from "../../src/core/identity/ids.js";
import { createTicketDigest } from "../../src/core/identity/digests.js";
import { MajikTicketFactory } from "../../src/core/services/factory.js";
import { MajikTicketIssuanceSnapshotFactory } from "../../src/core/services/issuance-snapshot.js";
import { buildCanonicalTicketPayloadBytes } from "../../src/core/protocol/v1/wire.js";
import type { TicketSignerIdentity } from "../../src/core/domain/types.js";

const draftCreatedAt = "2026-12-22T00:00:00.000Z";
const issuedAt = "2026-12-22T00:00:01.000Z";
const transcriptDomain = new TextEncoder().encode(
  "MajikTicket/MJKTIX/V1/signature-transcript\0",
);

function createDraft() {
  const factory = new MajikTicketFactory({
    clock: { now: () => new Date(draftCreatedAt) },
  });

  return factory.createDraft({
    authorityId: parseAuthorityId("authority-1"),
    issuerId: parseIssuerId("issuer-1"),
    profile: { id: "event-entry", version: 1 },
    profileData: {
      eventId: parseEventId("123e4567-e89b-42d3-a456-426614174001"),
      scheduleRevisionAtIssue: 1,
    },
    validity: { expiresAt: "2027-04-01T18:00:00.000Z" },
    usage: { mode: "single" },
    signingPolicy: {
      authoritySignerId: parseSignerId("event-owner"),
      issuerSignerId: parseSignerId("box-office"),
      authorityKeyId: parseAuthorityKeyId("authority-key-1"),
      issuerKeyId: parseAuthorityKeyId("issuer-key-1"),
      roster: {
        version: "roster-v1",
        digest: MajikHash.digest("roster", HASH_ALGORITHM_ID.SHA3_512),
      },
      requiredAlgorithms: ["pq:ml-dsa-87", "classic:ed25519"] as const,
      staff: { mode: "none" },
    },
  });
}

function createSnapshot(draft = createDraft()) {
  return new MajikTicketIssuanceSnapshotFactory({
    clock: { now: () => new Date(issuedAt) },
  }).create(draft);
}

describe("MajikTicketIssuanceSnapshotFactory", () => {
  it("captures issuedAt separately from draft createdAt and freezes canonical V1 payload bytes", () => {
    const draft = createDraft();
    const snapshot = createSnapshot(draft);
    const documentData = snapshot.toDocumentData();
    const bytes = snapshot.toCanonicalPayloadBytes();

    expect(draft.createdAt).toBe(draftCreatedAt);
    expect(snapshot.issuedAt).toBe(issuedAt);
    expect(documentData.validity).toEqual({
      issuedAt,
      expiresAt: "2027-04-01T18:00:00.000Z",
    });
    expect(bytes).toEqual(buildCanonicalTicketPayloadBytes(documentData));
    expect(snapshot.payloadDigest.toJSON()).toEqual(
      createTicketDigest(bytes, HASH_ALGORITHM_ID.SHA3_512).toJSON(),
    );
  });

  it("binds authority and issuer transcripts to the same payload digest but distinct purposes and identities", () => {
    const snapshot = createSnapshot();
    const authority = snapshot.createSignatureTranscript("ticket-authority");
    const issuer = snapshot.createSignatureTranscript("ticket-issuer");

    expect(authority.payloadDigest.toJSON()).toEqual(issuer.payloadDigest.toJSON());
    expect(authority.payloadDigest.toJSON()).toEqual(snapshot.payloadDigest.toJSON());
    expect(authority.role).toBe("authority");
    expect(authority.signerId).toBe("event-owner");
    expect(authority.keyId).toBe("authority-key-1");
    expect(issuer.role).toBe("issuer");
    expect(issuer.signerId).toBe("box-office");
    expect(issuer.keyId).toBe("issuer-key-1");
    expect(authority.purpose).toBe("ticket-authority");
    expect(issuer.purpose).toBe("ticket-issuer");
    expect(authority.toBytes()).not.toEqual(issuer.toBytes());

    const request = authority.toSignatureRequest("2027-03-01T00:00:00.000Z");
    expect(request.signerId).toBe("event-owner");
    expect(request.keyId).toBe("authority-key-1");
    expect(request.purpose).toBe("ticket-authority");
    expect(request.requiredAlgorithms).toEqual([
      "classic:ed25519",
      "pq:ml-dsa-87",
    ]);
    expect(request.validUntil).toBe("2027-03-01T00:00:00.000Z");
    expect(request.payload).toEqual(authority.toBytes());
  });

  it("encodes a versioned, domain-separated deterministic-CBOR transcript", () => {
    const transcript = createSnapshot().createSignatureTranscript("ticket-issuer");
    const bytes = transcript.toBytes();
    expect(bytes.slice(0, transcriptDomain.length)).toEqual(transcriptDomain);

    const value = decodeDeterministicCbor(bytes.slice(transcriptDomain.length));
    expect(value).toBeInstanceOf(Map);
    const map = value as Map<number, unknown>;
    expect(map.get(0)).toBe("MJKTIX-SIGNATURE-TRANSCRIPT");
    expect(map.get(1)).toBe(1);
    expect(map.get(2)).toBe(1);
    expect(map.get(3)).toBe(1);
    expect(map.get(4)).toBe(transcript.ticketId);
    expect(map.get(6)).toBe("ticket-issuer");
    expect(map.get(7)).toBe("issuer");
    expect(map.get(8)).toBe("box-office");
    expect(map.get(9)).toBe("issuer-key-1");
    expect(map.get(10)).toEqual(["classic:ed25519", "pq:ml-dsa-87"]);
  });

  it("returns defensive copies of canonical payload and transcript byte buffers", () => {
    const snapshot = createSnapshot();
    const originalPayload = snapshot.toCanonicalPayloadBytes();
    const alteredPayload = snapshot.toCanonicalPayloadBytes();
    alteredPayload.fill(0);
    expect(snapshot.toCanonicalPayloadBytes()).toEqual(originalPayload);

    const transcript = snapshot.createSignatureTranscript("ticket-authority");
    const first = transcript.toBytes();
    first.fill(0);
    expect(transcript.toBytes()[0]).toBe(transcriptDomain[0]);

    const request = transcript.toSignatureRequest();
    request.payload.fill(0);
    expect(transcript.toBytes()[0]).toBe(transcriptDomain[0]);
    expect(Object.isFrozen(transcript.requiredAlgorithms)).toBe(true);
  });

  it("rejects an issuance clock that moves backward before draft creation", () => {
    const draft = createDraft();
    const factory = new MajikTicketIssuanceSnapshotFactory({
      clock: { now: () => new Date("2026-12-21T23:59:59.000Z") },
    });
    expect(() => factory.create(draft)).toThrow(
      /issuedAt must not be earlier than the draft creation time/,
    );
  });

  it("rejects issuance snapshots created at or after the ticket expiry", () => {
    const draft = createDraft();
    const factory = new MajikTicketIssuanceSnapshotFactory({
      clock: { now: () => new Date("2027-04-01T18:00:00.000Z") },
    });
    expect(() => factory.create(draft)).toThrow(/expiresAt must be later than issuedAt/);
  });

  it("builds purpose-specific staff and holder transcripts and keeps finalization separate", () => {
    const snapshot = createSnapshot();
    const staff: TicketSignerIdentity = {
      signerId: parseSignerId("door-staff"),
      role: "staff",
      keyId: parseAuthorityKeyId("staff-key"),
      publicKeyFingerprint: "AA==" as never,
      algorithmCapabilities: ["classic:ed25519", "pq:ml-dsa-87"],
      verificationKeys: [],
    };
    const holder: TicketSignerIdentity = {
      signerId: parseSignerId("ticket-holder"),
      role: "holder",
      keyId: parseAuthorityKeyId("holder-key"),
      publicKeyFingerprint: "AQ==" as never,
      algorithmCapabilities: ["classic:ed25519", "pq:ml-dsa-87"],
      verificationKeys: [],
    };
    const staffTranscript = snapshot.createSignatureTranscript("staff-cosign", staff);
    const holderTranscript = snapshot.createSignatureTranscript("holder-acceptance", holder);
    expect(staffTranscript.role).toBe("staff");
    expect(staffTranscript.signerId).toBe(staff.signerId);
    expect(staffTranscript.purpose).toBe("staff-cosign");
    expect(holderTranscript.role).toBe("holder");
    expect(holderTranscript.signerId).toBe(holder.signerId);
    expect(holderTranscript.purpose).toBe("holder-acceptance");
    expect(staffTranscript.toBytes()).not.toEqual(holderTranscript.toBytes());
    expect(() => snapshot.createSignatureTranscript("finalization-attestation" as never)).toThrow(
      /Finalization attestation uses its separate transcript builder/,
    );
  });
});
