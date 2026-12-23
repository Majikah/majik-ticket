import { describe, expect, it } from "vitest";
import type { TicketAuthorityIdentity, TicketSignerIdentity } from "../../src/core/domain/types.js";
import type { OpaqueSignatureArtifact } from "../../src/core/domain/proofs.js";
import type {
  AuthorityManifestCheckpoint,
  AuthorityTrustAnchor,
  AuthorityTrustBundle,
  SignedAuthorityContextUpdate,
  SignedAuthorityManifest,
  SignedTicketStatusUpdate,
} from "../../src/core/domain/authority-records.js";
import { createAuthoritySignerRosterDigest } from "../../src/core/ports/authority-manifest.js";
import { AuthorityTrustService } from "../../src/core/services/authority-trust-service.js";
import { digestSignedAuthorityContextUpdate, digestSignedAuthorityManifest } from "../../src/core/protocol/v1/authority-records.js";
import {
  parseAuthorityId,
  parseAuthorityKeyId,
  parseIssuerId,
  parseMajikKeyFingerprint,
  parseSignerId,
  parseTicketId,
} from "../../src/core/identity/ids.js";

const authorityId = parseAuthorityId("authority-trust-fixture");
const keyId = parseAuthorityKeyId("authority-trust-root-key");
const issuerId = parseIssuerId("authority-trust-issuer");
const fingerprint = parseMajikKeyFingerprint(btoa(String.fromCharCode(...new Uint8Array(32).fill(3))));
const algorithms = ["classic:ed25519", "pq:ml-dsa-87"] as TicketSignerIdentity["algorithmCapabilities"];
const publicKey = btoa(String.fromCharCode(...new Uint8Array(32).fill(4)));
const signer: TicketSignerIdentity = Object.freeze({
  signerId: parseSignerId("authority-trust-root"),
  role: "authority",
  keyId,
  publicKeyFingerprint: fingerprint,
  principalId: authorityId,
  algorithmCapabilities: algorithms,
  verificationKeys: algorithms.map((id) => ({ id, publicKey })),
});
const issuerSigner: TicketSignerIdentity = Object.freeze({
  signerId: parseSignerId("authority-trust-issuer-signer"),
  role: "issuer",
  keyId: parseAuthorityKeyId("authority-trust-issuer-key"),
  publicKeyFingerprint: parseMajikKeyFingerprint(btoa(String.fromCharCode(...new Uint8Array(32).fill(8)))),
  principalId: issuerId,
  algorithmCapabilities: algorithms,
  verificationKeys: algorithms.map((id) => ({ id, publicKey })),
});
const authority: TicketAuthorityIdentity = Object.freeze({
  authorityId,
  keyId,
  publicKeyFingerprint: fingerprint,
  publicKey: new Uint8Array(32).fill(5),
  algorithmCapabilities: algorithms,
});
const rosterBase = {
  authorityId,
  version: "trust-roster-1",
  issuedAt: "2026-12-01T00:00:00.000Z",
  expiresAt: "2027-12-01T00:00:00.000Z",
  signers: [signer, issuerSigner],
  groups: [],
};
const roster = Object.freeze({ ...rosterBase, digest: createAuthoritySignerRosterDigest(rosterBase) });
const signature: OpaqueSignatureArtifact = {
  provider: "@majikah/majik-signature",
  version: 2,
  value: Uint8Array.of(1, 2, 3),
};
const manifest: SignedAuthorityManifest = {
  payload: {
    schema: "MJKTIX-AUTHORITY-MANIFEST",
    version: 1,
    authorityId,
    revision: 1,
    issuedAt: "2026-12-01T00:00:00.000Z",
    validUntil: "2027-01-01T00:00:00.000Z",
    signer,
    authority,
    roster,
    issuerDelegations: [{
      issuerId,
      signerId: issuerSigner.signerId,
      scopes: ["ticket.issue"],
      notBefore: "2026-12-01T00:00:00.000Z",
      expiresAt: "2026-12-15T00:00:00.000Z",
    }],
    metadataOrigins: ["https://authority.example.org"],
    policy: {
      manifestMaxAgeMs: 31_536_000_000,
      statusMaxAgeMs: 86_400_000,
      contextMaxAgeMs: 86_400_000,
      maxClockSkewMs: 30_000,
      auditRetentionDays: 365,
      receiptRetentionDays: 365,
    },
  },
  signature,
};
const status: SignedTicketStatusUpdate = {
  payload: {
    schema: "MJKTIX-TICKET-STATUS",
    version: 1,
    authorityId,
    revision: 1,
    issuedAt: "2026-12-02T00:00:00.000Z",
    validUntil: "2027-01-01T00:00:00.000Z",
    signer,
    revokedTickets: [{
      ticketId: parseTicketId("123e4567-e89b-42d3-a456-426614174010"),
      revokedAt: "2026-12-02T00:00:00.000Z",
      reason: "cancelled",
    }],
  },
  signature,
};
const context: SignedAuthorityContextUpdate = {
  payload: {
    schema: "MJKTIX-AUTHORITY-CONTEXT",
    version: 1,
    authorityId,
    profile: { id: "event-entry", version: 1 },
    revision: 1,
    issuedAt: "2026-12-02T00:00:00.000Z",
    effectiveAt: "2026-12-02T00:00:00.000Z",
    validUntil: "2027-01-01T00:00:00.000Z",
    signer,
    state: "active",
    payload: { eventState: "scheduled" },
  },
  signature,
};
const bundle: AuthorityTrustBundle = {
  schema: "MJKTIX-AUTHORITY-TRUST-BUNDLE",
  version: 1,
  authorityId,
  manifests: [manifest],
  statusUpdates: [status],
  contextUpdates: [context],
};

function createContextRevision(
  revision: number,
  previousDigest: ReturnType<typeof digestSignedAuthorityContextUpdate>,
  eventState: string,
): SignedAuthorityContextUpdate {
  const issuedAt = revision === 2
    ? "2026-12-02T01:00:00.000Z"
    : "2026-12-02T02:00:00.000Z";
  const payload: SignedAuthorityContextUpdate["payload"] = Object.freeze({
    ...context.payload,
    revision,
    previousDigest,
    issuedAt,
    effectiveAt: issuedAt,
    payload: { eventState, scheduleRevision: revision },
  });
  return Object.freeze({
    payload,
    signature: Object.freeze({ ...signature, value: Uint8Array.of(revision) }),
  });
}
const anchor: AuthorityTrustAnchor = {
  schema: "MJKTIX-AUTHORITY-TRUST-ANCHOR",
  version: 1,
  authorityId,
  rootSigner: signer,
  rootAuthority: authority,
  provisionedAt: "2026-12-01T00:00:00.000Z",
  minimumManifestRevision: 1,
  initialManifestDigest: digestSignedAuthorityManifest(manifest),
};
const clock = { now: () => new Date("2026-12-03T00:00:00.000Z") };
const signatureVerifier = { verify: async () => true };

describe("AuthorityTrustService", () => {
  it("authenticates an out-of-band root, manifest chain, status, and authority context", async () => {
    const service = new AuthorityTrustService({ anchor, bundle, signatureVerifier, clock });
    const verification = await service.verifyBundle();

    expect(verification.status).toBe("authenticated");
    if (verification.status !== "authenticated") return;

    expect(verification.manifestRevision).toBe(1);
    expect(verification.manifestDigest.equals(anchor.initialManifestDigest!)).toBe(true);
    expect(await service.isMetadataOriginTrusted("https://authority.example.org/metadata")).toBe(true);
    expect(await service.isMetadataOriginTrusted("https://attacker.example.org")).toBe(false);
    expect(await service.isMetadataOriginTrustedForAuthority(
      authorityId,
      "https://authority.example.org/metadata",
    )).toBe(true);
    expect(await service.isMetadataOriginTrustedForAuthority(
      parseAuthorityId("another-authority"),
      "https://authority.example.org/metadata",
    )).toBe(false);
  });

  it("resolves the exact ticket-pinned authority key and roster after authentication", async () => {
    const service = new AuthorityTrustService({ anchor, bundle, signatureVerifier, clock });
    const expected = { signerId: signer.signerId, keyId, publicKeyFingerprint: fingerprint, roster: { version: roster.version, digest: roster.digest } };

    const resolvedAuthority = await service.resolveAuthority(authorityId, expected);
    const resolvedSigner = await service.resolveSigner(authorityId, signer.signerId, expected.roster);
    const resolvedRoster = await service.resolveRoster(authorityId, expected.roster);

    expect(resolvedAuthority).toMatchObject({ status: "trusted", authority: { keyId, publicKeyFingerprint: fingerprint } });
    expect(resolvedSigner).toMatchObject({ status: "trusted", signer: { signerId: signer.signerId } });
    expect(resolvedRoster).toMatchObject({ status: "authenticated", roster: { version: roster.version } });
  });

  it("authorizes issuer proofs only when the pinned manifest grants ticket.issue at issuance time", async () => {
    const service = new AuthorityTrustService({ anchor, bundle, signatureVerifier, clock });
    const allowed = await service.resolveSigner(authorityId, issuerSigner.signerId, { version: roster.version, digest: roster.digest }, {
      role: "issuer",
      principalId: issuerId,
      requiredScope: "ticket.issue",
      authorizedAt: "2026-12-02T12:00:00.000Z",
    });
    const outsideWindow = await service.resolveSigner(authorityId, issuerSigner.signerId, { version: roster.version, digest: roster.digest }, {
      role: "issuer",
      principalId: issuerId,
      requiredScope: "ticket.issue",
      authorizedAt: "2026-12-31T23:59:59.000Z",
    });
    expect(allowed).toMatchObject({ status: "trusted" });
    expect(outsideWindow).toMatchObject({ status: "unauthorized" });
  });

  it("authenticates multiple signed context revisions through exact predecessor digests", async () => {
    const revision1Digest = digestSignedAuthorityContextUpdate(context);
    const revision2 = createContextRevision(2, revision1Digest, "rescheduled");
    const revision2Digest = digestSignedAuthorityContextUpdate(revision2);
    const revision3 = createContextRevision(3, revision2Digest, "rescheduled");
    const revision3Digest = digestSignedAuthorityContextUpdate(revision3);
    const service = new AuthorityTrustService({
      anchor,
      bundle: { ...bundle, contextUpdates: [context, revision2, revision3] },
      signatureVerifier,
      // Revision 3 is effective, and the fixed clock remains within the
      // manifest's one-day context freshness window.
      clock: { now: () => new Date("2026-12-02T03:00:00.000Z") },
    });

    expect(revision2.payload.previousDigest?.equals(revision1Digest)).toBe(true);
    expect(revision3.payload.previousDigest?.equals(revision2Digest)).toBe(true);
    expect((await service.verifyBundle()).status).toBe("authenticated");

    const resolved = await service.resolve({
      authorityId,
      profile: { id: "event-entry", version: 1 },
      revision: 1,
      digest: revision1Digest,
    });

    expect(resolved).toMatchObject({
      status: "current",
      snapshot: {
        reference: { revision: 3, digest: revision3Digest },
        payload: {
          state: "active",
          value: { eventState: "rescheduled", scheduleRevision: 3 },
        },
      },
    });
  });

  it("rejects a successor that names the wrong predecessor digest", async () => {
    const unrelatedPredecessor: SignedAuthorityContextUpdate = {
      payload: { ...context.payload, payload: { eventState: "unrelated-predecessor" } },
      signature,
    };
    const successor = createContextRevision(
      2,
      digestSignedAuthorityContextUpdate(unrelatedPredecessor),
      "rescheduled",
    );
    const service = new AuthorityTrustService({
      anchor,
      bundle: { ...bundle, contextUpdates: [context, successor] },
      signatureVerifier,
      clock,
    });

    const verification = await service.verifyBundle();
    expect(verification.status).toBe("invalid");
    if (verification.status === "invalid") {
      expect(verification.reason).toContain("contiguous predecessor-linked chain");
    }
  });

  it("rejects an authority-context update with an invalid signature", async () => {
    const service = new AuthorityTrustService({
      anchor,
      bundle,
      signatureVerifier: {
        verify: async (request) => request.purpose !== "authority-context-update-v1",
      },
      clock,
    });

    const verification = await service.verifyBundle();
    expect(verification.status).toBe("invalid");
    if (verification.status === "invalid") {
      expect(verification.reason).toContain("signature failed verification");
    }
  });

  it("rejects authority-context revision gaps", async () => {
    const revision3 = createContextRevision(
      3,
      digestSignedAuthorityContextUpdate(context),
      "rescheduled-with-gap",
    );
    const service = new AuthorityTrustService({
      anchor,
      bundle: { ...bundle, contextUpdates: [context, revision3] },
      signatureVerifier,
      clock,
    });

    const verification = await service.verifyBundle();
    expect(verification.status).toBe("invalid");
    if (verification.status === "invalid") {
      expect(verification.reason).toContain("contiguous predecessor-linked chain");
    }
  });

  it("rejects authority-context revision rollback within a supplied chain", async () => {
    const revision2 = createContextRevision(
      2,
      digestSignedAuthorityContextUpdate(context),
      "rescheduled",
    );
    const service = new AuthorityTrustService({
      anchor,
      bundle: { ...bundle, contextUpdates: [context, revision2, context] },
      signatureVerifier,
      clock,
    });

    const verification = await service.verifyBundle();
    expect(verification.status).toBe("invalid");
    if (verification.status === "invalid") {
      expect(verification.reason).toContain("contiguous predecessor-linked chain");
    }
  });

  it("rejects competing successors that fork the same authority-context revision", async () => {
    const predecessorDigest = digestSignedAuthorityContextUpdate(context);
    const firstSuccessor = createContextRevision(2, predecessorDigest, "rescheduled-a");
    const competingSuccessor = createContextRevision(2, predecessorDigest, "rescheduled-b");
    const service = new AuthorityTrustService({
      anchor,
      bundle: { ...bundle, contextUpdates: [context, firstSuccessor, competingSuccessor] },
      signatureVerifier,
      clock,
    });

    const verification = await service.verifyBundle();
    expect(verification.status).toBe("invalid");
    if (verification.status === "invalid") {
      expect(verification.reason).toContain("contiguous predecessor-linked chain");
    }
  });

  it("blocks a context-chain rollback below the revision pinned by a ticket", async () => {
    const revision2 = createContextRevision(
      2,
      digestSignedAuthorityContextUpdate(context),
      "rescheduled",
    );
    const service = new AuthorityTrustService({
      anchor,
      bundle: { ...bundle, contextUpdates: [context] },
      signatureVerifier,
      clock,
    });

    const resolved = await service.resolve({
      authorityId,
      profile: { id: "event-entry", version: 1 },
      revision: 2,
      digest: digestSignedAuthorityContextUpdate(revision2),
    });

    expect(resolved).toMatchObject({
      status: "incomplete",
      missingRevisions: [2],
    });
  });

  it("returns authenticated revocation and current profile context", async () => {
    const service = new AuthorityTrustService({ anchor, bundle, signatureVerifier, clock });
    const ticketId = status.payload.revokedTickets[0]!.ticketId;
    const resolvedStatus = await service.resolveStatus(authorityId, ticketId, "2026-12-03T00:00:00.000Z");
    const resolvedContext = await service.resolve({
      authorityId,
      profile: { id: "event-entry", version: 1 },
      revision: 1,
    });

    expect(resolvedStatus).toMatchObject({ status: "revoked", ticketId, revokedAt: "2026-12-02T00:00:00.000Z" });
    expect(resolvedContext).toMatchObject({ status: "current", snapshot: { payload: { state: "active", value: { eventState: "scheduled" } } } });
  });

  it("rejects a trust bundle that is behind an independently retained checkpoint", async () => {
    const checkpoint: AuthorityManifestCheckpoint = {
      schema: "MJKTIX-AUTHORITY-CHECKPOINT",
      version: 1,
      authorityId,
      revision: 2,
      digest: digestSignedAuthorityManifest(manifest),
    };
    const service = new AuthorityTrustService({ anchor, bundle, signatureVerifier, clock, checkpoint });
    const verification = await service.verifyBundle();
    expect(verification.status).toBe("invalid");
  });
});
