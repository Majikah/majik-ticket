import { describe, expect, it } from "vitest";
import { MajikTicketError } from "../../../src/core/errors/errors.js";
import { createSeededRandom } from "../../fuzzing/seeded-random.js";
import type { TicketAuthorityIdentity, TicketSignerIdentity } from "../../../src/core/domain/types.js";
import type { OpaqueSignatureArtifact } from "../../../src/core/domain/proofs.js";
import {
  authorityRecordContentType,
  type AuthorityManifestPayload,
  type AuthorityTrustBundle,
  type SignedAuthorityManifest,
  type SignedAuthorityContextUpdate,
  type SignedTicketStatusUpdate,
} from "../../../src/core/domain/authority-records.js";
import {
  digestSignedAuthorityContextUpdate,
  digestSignedAuthorityManifest,
  digestSignedTicketStatusUpdate,
  parseAuthorityTrustBundle,
  parseSignedAuthorityManifest,
  serializeAuthorityTrustBundle,
  serializeSignedAuthorityManifest,
} from "../../../src/core/protocol/v1/authority-records.js";
import { createAuthoritySignerRosterDigest } from "../../../src/core/ports/authority-manifest.js";
import {
  parseAuthorityId,
  parseAuthorityKeyId,
  parseMajikKeyFingerprint,
  parseSignerId,
  parseTicketId,
} from "../../../src/core/identity/ids.js";

const authorityId = parseAuthorityId("phase-six-authority");
const authorityKeyId = parseAuthorityKeyId("phase-six-authority-key");
const fingerprint = parseMajikKeyFingerprint(btoa(String.fromCharCode(...new Uint8Array(32).fill(7))));
const algorithms = ["classic:ed25519", "pq:ml-dsa-87"] as TicketSignerIdentity["algorithmCapabilities"];
const publicKey = btoa(String.fromCharCode(...new Uint8Array(32).fill(9)));

const signer: TicketSignerIdentity = Object.freeze({
  signerId: parseSignerId("phase-six-root-signer"),
  role: "authority",
  keyId: authorityKeyId,
  publicKeyFingerprint: fingerprint,
  principalId: authorityId,
  algorithmCapabilities: algorithms,
  verificationKeys: Object.freeze(algorithms.map((id) => Object.freeze({ id, publicKey }))),
});

const authority: TicketAuthorityIdentity = Object.freeze({
  authorityId,
  keyId: authorityKeyId,
  publicKeyFingerprint: fingerprint,
  publicKey: new Uint8Array(32).fill(11),
  algorithmCapabilities: algorithms,
});

const rosterBase = {
  authorityId,
  version: "roster-1",
  issuedAt: "2026-12-01T00:00:00.000Z",
  expiresAt: "2027-12-01T00:00:00.000Z",
  signers: [signer],
  groups: [],
};
const roster = Object.freeze({
  ...rosterBase,
  digest: createAuthoritySignerRosterDigest(rosterBase),
});

const manifestPayload: AuthorityManifestPayload = Object.freeze({
  schema: "MJKTIX-AUTHORITY-MANIFEST",
  version: 1,
  authorityId,
  revision: 1,
  issuedAt: "2026-12-01T00:00:00.000Z",
  validUntil: "2027-06-01T00:00:00.000Z",
  signer,
  authority,
  roster,
  issuerDelegations: [],
  metadataOrigins: ["https://tickets.example.org"],
  policy: {
    manifestMaxAgeMs: 31_536_000_000,
    statusMaxAgeMs: 86_400_000,
    contextMaxAgeMs: 86_400_000,
    maxClockSkewMs: 30_000,
    auditRetentionDays: 365,
    receiptRetentionDays: 365,
  },
});

const signature: OpaqueSignatureArtifact = Object.freeze({
  provider: "@majikah/majik-signature",
  version: 2,
  value: Uint8Array.of(1, 2, 3),
});

const manifest: SignedAuthorityManifest = Object.freeze({
  payload: manifestPayload,
  signature,
});

const revokedTicketId = parseTicketId("123e4567-e89b-42d3-a456-426614174000");
const status: SignedTicketStatusUpdate = Object.freeze({
  payload: Object.freeze({
    schema: "MJKTIX-TICKET-STATUS",
    version: 1,
    authorityId,
    revision: 1,
    issuedAt: "2026-12-02T00:00:00.000Z",
    validUntil: "2027-01-02T00:00:00.000Z",
    signer,
    revokedTickets: [{ ticketId: revokedTicketId, revokedAt: "2026-12-01T12:00:00.000Z", reason: "cancelled" }],
  }),
  signature,
});

const context: SignedAuthorityContextUpdate = Object.freeze({
  payload: Object.freeze({
    schema: "MJKTIX-AUTHORITY-CONTEXT",
    version: 1,
    authorityId,
    profile: { id: "event-entry" as const, version: 1 },
    revision: 1,
    issuedAt: "2026-12-02T00:00:00.000Z",
    effectiveAt: "2026-12-02T00:00:00.000Z",
    validUntil: "2027-01-02T00:00:00.000Z",
    signer,
    state: "active",
    payload: { eventState: "scheduled", revision: 1 },
  }),
  signature,
});

describe("MJKTIX V1 authority records", () => {
  it("uses distinct signature content types for each authority-record purpose", () => {
    expect(authorityRecordContentType("authority-manifest-v1")).not.toBe(
      authorityRecordContentType("ticket-status-update-v1"),
    );
    expect(authorityRecordContentType("authority-key-transition-v1")).not.toBe(
      authorityRecordContentType("authority-context-update-v1"),
    );
  });

  it("round-trips a signed authority manifest through deterministic CBOR", () => {
    const bytes = serializeSignedAuthorityManifest(manifest);
    const parsed = parseSignedAuthorityManifest(bytes);

    expect(parsed.payload.authorityId).toBe(authorityId);
    expect(parsed.payload.revision).toBe(1);
    expect(parsed.payload.roster.digest.equals(roster.digest)).toBe(true);
    expect(digestSignedAuthorityManifest(parsed).equals(digestSignedAuthorityManifest(manifest))).toBe(true);
    expect(serializeSignedAuthorityManifest(parsed)).toEqual(bytes);
  });

  it("round-trips manifests, cumulative revocations, and profile context in a trust bundle", () => {
    const bundle: AuthorityTrustBundle = Object.freeze({
      schema: "MJKTIX-AUTHORITY-TRUST-BUNDLE",
      version: 1,
      authorityId,
      manifests: [manifest],
      statusUpdates: [status],
      contextUpdates: [context],
    });
    const bytes = serializeAuthorityTrustBundle(bundle);
    const parsed = parseAuthorityTrustBundle(bytes);

    expect(parsed.manifests).toHaveLength(1);
    expect(parsed.statusUpdates[0]?.payload.revokedTickets).toEqual(status.payload.revokedTickets);
    expect(parsed.contextUpdates[0]?.payload.state).toBe("active");
    expect(digestSignedTicketStatusUpdate(parsed.statusUpdates[0]!).equals(digestSignedTicketStatusUpdate(status))).toBe(true);
    expect(digestSignedAuthorityContextUpdate(parsed.contextUpdates[0]!).equals(digestSignedAuthorityContextUpdate(context))).toBe(true);
    expect(serializeAuthorityTrustBundle(parsed)).toEqual(bytes);
  });

  it("rejects a trust bundle with an altered domain separator or truncated record", () => {
    const bundle: AuthorityTrustBundle = Object.freeze({
      schema: "MJKTIX-AUTHORITY-TRUST-BUNDLE",
      version: 1,
      authorityId,
      manifests: [manifest],
      statusUpdates: [],
      contextUpdates: [],
    });
    const bytes = serializeAuthorityTrustBundle(bundle);
    const altered = Uint8Array.from(bytes);
    altered[0] ^= 0xff;
    expect(() => parseAuthorityTrustBundle(altered)).toThrow();
    expect(() => parseAuthorityTrustBundle(bytes.subarray(0, 3))).toThrow();
  });

  it("keeps seeded authority trust-bundle mutations within typed parser boundaries", () => {
    const bundle: AuthorityTrustBundle = Object.freeze({
      schema: "MJKTIX-AUTHORITY-TRUST-BUNDLE",
      version: 1,
      authorityId,
      manifests: [manifest],
      statusUpdates: [status],
      contextUpdates: [context],
    });
    const canonical = serializeAuthorityTrustBundle(bundle);
    const next = createSeededRandom(0xa17b0a1d);

    for (let sample = 0; sample < 128; sample += 1) {
      const candidate = Uint8Array.from(canonical);
      const offset = next() % candidate.byteLength;
      const bit = 1 << (next() % 8);
      candidate[offset] = candidate[offset]! ^ bit;

      try {
        const parsed = parseAuthorityTrustBundle(candidate);
        expect(serializeAuthorityTrustBundle(parsed)).toEqual(candidate);
      } catch (error) {
        expect(error).toBeInstanceOf(MajikTicketError);
      }
    }
  });

});
