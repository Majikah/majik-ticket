import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { KeyId, MajikKey } from "@majikah/majik-key";
import { MajikSignatureEnvelopeV2, MajikSignatureRecordV2 } from "@majikah/majik-signature";
import type { TicketSignerIdentity } from "../../src/core/domain/types.js";
import { MajikTicketError } from "../../src/core/errors/errors.js";
import { createSeededRandom } from "../fuzzing/seeded-random.js";
import { MajikKeySigningProvider } from "../../src/adapters/majik-key-signing-provider.js";
import type { MajikKeySignerBinding } from "../../src/adapters/majik-key-signing-provider.js";
import { parseAuthorityId, parseAuthorityKeyId, parseEventId, parseIssuerId, parseSignerId } from "../../src/core/identity/ids.js";
import { MajikTicketFactory } from "../../src/core/services/factory.js";
import { MajikTicket } from "../../src/core/majik-ticket.js";
import { MajikTicketIssuanceCoordinator } from "../../src/core/services/issuance-coordinator.js";
import { TICKET_ISSUANCE_SCOPE } from "../../src/core/domain/authority-records.js";
import { createAuthoritySignerRosterDigest, type AuthoritySignerRosterSnapshot } from "../../src/core/ports/authority-manifest.js";
import type { TrustResolver } from "../../src/core/ports/trust.js";

const PASSPHRASE = "TestPassphrase123!";
const AUTHORITY_ID = parseAuthorityId("coordinator-authority");
const ISSUER_ID = parseIssuerId("coordinator-issuer-principal");
const AUTHORITY_SIGNER_ID = parseSignerId("coordinator-authority-signer");
const ISSUER_SIGNER_ID = parseSignerId("coordinator-issuer-signer");
const STAFF_SIGNER_ID = parseSignerId("coordinator-staff-signer");
const STAFF_TWO_SIGNER_ID = parseSignerId("coordinator-staff-two-signer");
const HOLDER_SIGNER_ID = parseSignerId("coordinator-holder-signer");
const AUTHORITY_KEY_ID = parseAuthorityKeyId("coordinator-authority-key");
const ISSUER_KEY_ID = parseAuthorityKeyId("coordinator-issuer-key");
const STAFF_KEY_ID = parseAuthorityKeyId("coordinator-staff-key");
const STAFF_TWO_KEY_ID = parseAuthorityKeyId("coordinator-staff-two-key");
const HOLDER_KEY_ID = parseAuthorityKeyId("coordinator-holder-key");
const NOW = "2026-12-22T06:50:00.000Z";
const EXPIRES = "2027-01-01T00:00:00.000Z";
const REQUIRED_ALGORITHMS = [KeyId.ED25519, KeyId.ML_DSA_87] as const;
const clock = { now: () => new Date(NOW) };

let authorityKey: MajikKey | undefined;
let issuerKey: MajikKey | undefined;
let staffKey: MajikKey | undefined;
let staffTwoKey: MajikKey | undefined;
let holderKey: MajikKey | undefined;
let generatedMnemonics: string[] = [];

beforeAll(async () => {
  const mnemonics = await Promise.all([
    MajikKey.generateMnemonic(128, "en"),
    MajikKey.generateMnemonic(128, "en"),
    MajikKey.generateMnemonic(128, "en"),
    MajikKey.generateMnemonic(128, "en"),
    MajikKey.generateMnemonic(128, "en"),
  ]);
  generatedMnemonics = mnemonics;
  [authorityKey, issuerKey, staffKey, staffTwoKey, holderKey] = await Promise.all([
    MajikKey.create(mnemonics[0]!, PASSPHRASE, "Coordinator authority"),
    MajikKey.create(mnemonics[1]!, PASSPHRASE, "Coordinator issuer"),
    MajikKey.create(mnemonics[2]!, PASSPHRASE, "Coordinator staff"),
    MajikKey.create(mnemonics[3]!, PASSPHRASE, "Coordinator second staff"),
    MajikKey.create(mnemonics[4]!, PASSPHRASE, "Coordinator holder"),
  ]);
});

afterAll(() => {
  authorityKey?.lock();
  issuerKey?.lock();
  staffKey?.lock();
  staffTwoKey?.lock();
  holderKey?.lock();
  generatedMnemonics = [];
});

/** Find secret-bearing property names without scanning opaque Base64 values. */
function findSecretFieldPaths(value: unknown, path = "$"): string[] {
  if (Array.isArray(value)) {
    return value.flatMap((entry, index) => findSecretFieldPaths(entry, `${path}[${index}]`));
  }
  if (value === null || typeof value !== "object" || value instanceof Uint8Array) {
    return [];
  }

  return Object.entries(value).flatMap(([key, entry]) => {
    const fieldPath = `${path}.${key}`;
    const normalizedKey = key.replace(/[-_]/g, "");
    return /private|secret|mnemonic|passphrase|seed|entropy|recovery|xprv/i.test(normalizedKey)
      ? [fieldPath]
      : findSecretFieldPaths(entry, fieldPath);
  });
}

function makeProvider(): MajikKeySigningProvider {
  const signers: MajikKeySignerBinding[] = [
    {
      signerId: AUTHORITY_SIGNER_ID,
      keyId: AUTHORITY_KEY_ID,
      role: "authority",
      key: authorityKey!,
      algorithms: REQUIRED_ALGORITHMS,
      principalId: AUTHORITY_ID,
    },
    {
      signerId: ISSUER_SIGNER_ID,
      keyId: ISSUER_KEY_ID,
      role: "issuer",
      key: issuerKey!,
      algorithms: REQUIRED_ALGORITHMS,
      principalId: ISSUER_ID,
    },
    {
      signerId: STAFF_SIGNER_ID,
      keyId: STAFF_KEY_ID,
      role: "staff",
      key: staffKey!,
      algorithms: REQUIRED_ALGORITHMS,
    },
    {
      signerId: STAFF_TWO_SIGNER_ID,
      keyId: STAFF_TWO_KEY_ID,
      role: "staff",
      key: staffTwoKey!,
      algorithms: REQUIRED_ALGORITHMS,
    },
    {
      signerId: HOLDER_SIGNER_ID,
      keyId: HOLDER_KEY_ID,
      role: "holder",
      key: holderKey!,
      algorithms: REQUIRED_ALGORITHMS,
      holderRef: "recipient:one",
    },
  ];
  return new MajikKeySigningProvider({
    signers,
    authorities: [{ authorityId: AUTHORITY_ID, signerId: AUTHORITY_SIGNER_ID }],
  });
}

async function createCoordinator(
  staffMode: "explicit" | "all-of" | "threshold" = "explicit",
  provider = makeProvider(),
) {
  const identities = await Promise.all([
    provider.resolveSigner(AUTHORITY_SIGNER_ID),
    provider.resolveSigner(ISSUER_SIGNER_ID),
    provider.resolveSigner(STAFF_SIGNER_ID),
    provider.resolveSigner(STAFF_TWO_SIGNER_ID),
  ]);
  const signerIdentities: TicketSignerIdentity[] = identities.map((identity) => {
    if (!identity) throw new Error("Test signing provider did not resolve the configured roster signer.");
    return identity;
  });
  const rosterVersion = "roster-2026-12";
  const groups = staffMode === "explicit"
    ? []
    : [{ groupId: "gate-staff", signerIds: [STAFF_SIGNER_ID, STAFF_TWO_SIGNER_ID] }];
  const baseRoster = {
    authorityId: AUTHORITY_ID,
    version: rosterVersion,
    issuedAt: "2026-12-21T00:00:00.000Z",
    expiresAt: "2028-01-01T00:00:00.000Z",
    signers: signerIdentities,
    groups,
  };
  const roster: AuthoritySignerRosterSnapshot = {
    ...baseRoster,
    digest: createAuthoritySignerRosterDigest(baseRoster),
  };
  const signerTrustCalls: Array<Parameters<TrustResolver["resolveSigner"]>> = [];
  const trustResolver: TrustResolver = {
    resolveAuthority: async (authorityId) => {
      const authority = await provider.resolveAuthority(authorityId);
      return authority
        ? { status: "trusted", authority }
        : { status: "missing", reason: "Authority has no independently provisioned trust anchor." };
    },
    resolveSigner: async (authorityId, signerId, expectedRoster, authorization) => {
      signerTrustCalls.push([authorityId, signerId, expectedRoster, authorization]);
      const signer = await provider.resolveSigner(signerId);
      return signer
        ? { status: "trusted", signer }
        : { status: "missing", reason: "Signer is not trusted." };
    },
  };
  const coordinator = new MajikTicketIssuanceCoordinator({
    signerProvider: provider,
    authorityProvider: provider,
    holderSignerResolver: provider,
    trustResolver,
    rosterResolver: {
      resolveRoster: async () => ({ status: "authenticated", roster }),
    },
    clock,
  });
  const factory = new MajikTicketFactory({ clock });
  const draft = factory.createDraft({
    authorityId: AUTHORITY_ID,
    issuerId: ISSUER_ID,
    profile: { id: "event-entry", version: 1 },
    profileData: {
      eventId: parseEventId("123e4567-e89b-42d3-a456-426614174001"),
      scheduleRevisionAtIssue: 1,
    },
    validity: { expiresAt: EXPIRES },
    usage: { mode: "single" },
    holderPolicy: {
      mode: "bound",
      holderRef: "recipient:one",
      publicKeyFingerprint: holderKey!.fingerprint,
      acceptance: "required",
    },
    signingPolicy: {
      authoritySignerId: AUTHORITY_SIGNER_ID,
      issuerSignerId: ISSUER_SIGNER_ID,
      authorityKeyId: AUTHORITY_KEY_ID,
      issuerKeyId: ISSUER_KEY_ID,
      roster: { version: roster.version, digest: roster.digest },
      requiredAlgorithms: [...REQUIRED_ALGORITHMS],
      staff: staffMode === "threshold"
        ? { mode: "threshold", groupId: "gate-staff", rosterVersion, requiredCount: 1 }
        : staffMode === "all-of"
          ? { mode: "all-of", groupId: "gate-staff", rosterVersion }
          : { mode: "explicit", requiredSignerIds: [STAFF_SIGNER_ID] },
    },
  });
  return { coordinator, draft, roster, provider, signerTrustCalls };
}

describe("MajikTicketIssuanceCoordinator", () => {
  it("collects distinct authority, issuer, staff, and bound-holder proofs then seals and attests finalization", async () => {
    const { coordinator, draft, roster, signerTrustCalls } = await createCoordinator();
    const pending = await coordinator.issue(draft);

    const issuerTrustCall = signerTrustCalls.find(([, signerId]) => signerId === ISSUER_SIGNER_ID);
    if (!issuerTrustCall) throw new Error("Issuer trust resolution was not requested.");
    expect(issuerTrustCall[0]).toBe(AUTHORITY_ID);
    expect(issuerTrustCall[2]).toEqual({
      version: roster.version,
      digest: roster.digest,
    });
    expect(issuerTrustCall[3]).toEqual({
      role: "issuer",
      principalId: ISSUER_ID,
      requiredScope: TICKET_ISSUANCE_SCOPE,
      authorizedAt: NOW,
    });

    const authorityTrustCall = signerTrustCalls.find(([, signerId]) => signerId === AUTHORITY_SIGNER_ID);
    if (!authorityTrustCall) throw new Error("Authority signer trust resolution was not requested.");
    expect(authorityTrustCall[2]).toEqual({
      version: roster.version,
      digest: roster.digest,
    });
    expect(authorityTrustCall[3]).toEqual({
      role: "authority",
      principalId: AUTHORITY_ID,
      authorizedAt: NOW,
    });

    expect(pending.status).toBe("pending");
    expect(pending.missingSignerIds).toEqual([HOLDER_SIGNER_ID, STAFF_SIGNER_ID]);
    expect(pending.collectedProofs.map((proof) => proof.purpose)).toEqual([
      "ticket-authority",
      "ticket-issuer",
    ]);

    const withStaff = await coordinator.collectSignature(pending, STAFF_SIGNER_ID);
    expect(withStaff.missingSignerIds).toEqual([HOLDER_SIGNER_ID]);
    const withHolder = await coordinator.collectSignature(withStaff, HOLDER_SIGNER_ID);
    expect(withHolder.missingSignerIds).toEqual([]);

    const ticket = await coordinator.finalize(withHolder);
    expect(ticket.ticketId).toBe(draft.ticketId);
    expect(ticket.trustState).toBe("unverified");
    expect(ticket.proofs.signerProofs).toHaveLength(4);
    expect(ticket.proofs.signerProofs.map((proof) => proof.role).sort()).toEqual([
      "authority",
      "holder",
      "issuer",
      "staff",
    ]);

    const envelopeArtifact = ticket.proofs.signatureEnvelope.value;
    expect(envelopeArtifact).toBeInstanceOf(MajikSignatureEnvelopeV2);
    const envelope = envelopeArtifact as MajikSignatureEnvelopeV2;
    expect(envelope.signatures).toHaveLength(4);
    expect(envelope.signatures.every((record) =>
      record.algorithms.length === REQUIRED_ALGORITHMS.length &&
      REQUIRED_ALGORITHMS.every((algorithm) => record.algorithms.includes(algorithm)),
    )).toBe(true);
    expect(envelope.verifyPolicyIntegrity().valid).toBe(true);
    expect(envelope.verifySeal().valid).toBe(true);

    expect(ticket.proofs.holderAcceptance?.value).toBeInstanceOf(MajikSignatureRecordV2);
    expect(ticket.proofs.finalizationAttestation.value).toBeInstanceOf(MajikSignatureRecordV2);
    expect(ticket.proofs.finalizationAttestationSigner.keyFingerprint).toBe(authorityKey!.fingerprint);
    await expect(coordinator.finalize(withHolder)).rejects.toMatchObject({
      code: "INVALID_TICKET",
    });
  });

  it("requires each selected signer to contribute one proof and rejects stale pending handles", async () => {
    const { coordinator, draft } = await createCoordinator();
    const pending = await coordinator.issue(draft);
    const next = await coordinator.collectSignature(pending, STAFF_SIGNER_ID);
    await expect(coordinator.collectSignature(pending, HOLDER_SIGNER_ID)).rejects.toMatchObject({
      code: "INVALID_TICKET",
    });
    await expect(coordinator.collectSignature(next, STAFF_SIGNER_ID)).rejects.toMatchObject({
      code: "SIGNER_POLICY_NOT_SATISFIED",
    });
  });

  it("requires every member of an all-of staff group before finalization", async () => {
    const { coordinator, draft } = await createCoordinator("all-of");
    const pending = await coordinator.issue(draft);
    const withFirstStaff = await coordinator.collectSignature(pending, STAFF_SIGNER_ID);
    const withHolder = await coordinator.collectSignature(withFirstStaff, HOLDER_SIGNER_ID);

    await expect(coordinator.finalize(withHolder)).rejects.toMatchObject({
      code: "MISSING_REQUIRED_SIGNATURE",
    });

    const withSecondStaff = await coordinator.collectSignature(withHolder, STAFF_TWO_SIGNER_ID);
    const ticket = await coordinator.finalize(withSecondStaff);
    expect(ticket.proofs.signerProofs.filter((proof) => proof.role === "staff")).toHaveLength(2);
  });

  it("accepts any authorized K-of-N staff signer rather than preselecting the first K", async () => {
    const { coordinator, draft } = await createCoordinator("threshold");
    const pending = await coordinator.issue(draft);
    expect(pending.missingSignerIds).toEqual([
      HOLDER_SIGNER_ID,
      STAFF_SIGNER_ID,
      STAFF_TWO_SIGNER_ID,
    ]);

    const withAlternateStaff = await coordinator.collectSignature(pending, STAFF_TWO_SIGNER_ID);
    expect(withAlternateStaff.missingSignerIds).toEqual([HOLDER_SIGNER_ID]);
    const withHolder = await coordinator.collectSignature(withAlternateStaff, HOLDER_SIGNER_ID);
    const ticket = await coordinator.finalize(withHolder);

    expect(ticket.proofs.signerProofs.map((proof) => proof.signerId)).toContain(STAFF_TWO_SIGNER_ID);
    expect(ticket.proofs.signerProofs.map((proof) => proof.signerId)).not.toContain(STAFF_SIGNER_ID);
  });

  it("fails closed when the roster resolver does not authenticate the authority roster", async () => {
    const { coordinator, draft, provider } = await createCoordinator("explicit");
    const identities = await Promise.all([
      provider.resolveSigner(AUTHORITY_SIGNER_ID),
      provider.resolveSigner(ISSUER_SIGNER_ID),
    ]);
    expect(identities.every(Boolean)).toBe(true);
    const failing = new MajikTicketIssuanceCoordinator({
      signerProvider: provider,
      authorityProvider: provider,
      trustResolver: {
        resolveAuthority: async (authorityId) => ({
          status: "trusted",
          authority: (await provider.resolveAuthority(authorityId))!,
        }),
        resolveSigner: async (_authorityId, signerId) => ({
          status: "trusted",
          signer: (await provider.resolveSigner(signerId))!,
        }),
      },
      rosterResolver: {
        resolveRoster: async () => ({ status: "invalid", reason: "Roster signature is not trusted." }),
      },
      clock,
    });
    await expect(failing.issue(draft)).rejects.toMatchObject({
      code: "UNTRUSTED_AUTHORITY",
    });
  });

  it("issues, finalizes, and round-trips all six built-in ticket profiles", async () => {
    const base = await createCoordinator();
    const source = base.draft.toSnapshot();
    const factory = new MajikTicketFactory({ clock });
    const sdk = new MajikTicket();
    const windowStart = "2026-12-23T10:00:00.000Z";
    const windowEnd = "2026-12-23T11:00:00.000Z";
    const profiles: readonly { readonly id: string; readonly profileData: unknown }[] = [
      {
        id: "event-entry",
        profileData: {
          eventId: parseEventId("123e4567-e89b-42d3-a456-426614174001"),
          scheduleRevisionAtIssue: 1,
          admissionClass: "general",
        },
      },
      {
        id: "queue",
        profileData: { queueId: "queue-01", serviceId: "service-01", claimNumber: "042" },
      },
      {
        id: "boarding",
        profileData: {
          carrierId: "carrier-01",
          journeyId: "journey-01",
          origin: "MNL",
          destination: "CEB",
          departureAt: windowStart,
          seat: "14A",
        },
      },
      {
        id: "reservation",
        profileData: { resourceId: "room-01", startsAt: windowStart, endsAt: windowEnd },
      },
      {
        id: "claim",
        profileData: {
          itemRef: "order-01",
          collectionLocation: "desk-01",
          claimWindow: { startsAt: windowStart, endsAt: windowEnd },
        },
      },
      {
        id: "access-pass",
        profileData: {
          facilityId: "facility-01",
          zoneIds: ["north", "south"],
          accessWindow: { startsAt: windowStart, endsAt: windowEnd },
        },
      },
    ];

    for (const entry of profiles) {
      const draft = factory.createDraft({
        authorityId: source.authorityId,
        issuerId: source.issuerId,
        profile: { id: entry.id, version: 1 },
        profileData: entry.profileData,
        validity: source.validity,
        usage: source.usage,
        holderPolicy: source.holderPolicy,
        signingPolicy: source.signingPolicy,
        extensions: source.extensions,
        ...(source.metadata !== undefined ? { metadata: source.metadata } : {}),
        transferPolicy: source.transferPolicy,
        ...(source.authorityContext !== undefined ? { authorityContext: source.authorityContext } : {}),
        ...(source.supersedes !== undefined ? { supersedes: source.supersedes } : {}),
      } as never);

      let pending = await base.coordinator.issue(draft);
      pending = await base.coordinator.collectSignature(pending, STAFF_SIGNER_ID);
      pending = await base.coordinator.collectSignature(pending, HOLDER_SIGNER_ID);
      const finalized = await base.coordinator.finalize(pending);
      const bytes = await sdk.serialize(finalized);
      const parsed = await sdk.parse(bytes);

      expect(finalized.profile.id).toBe(entry.id);
      expect(parsed.profile.id).toBe(entry.id);
      expect(parsed.trustState).toBe("unverified");
      expect(parsed.ticketId).toBe(finalized.ticketId);
    }
  });


  it("exports and restores a pending session only after re-authenticating trust and verifying stored signatures", async () => {
    const first = await createCoordinator();
    let pending = await first.coordinator.issue(first.draft);
    pending = await first.coordinator.collectSignature(pending, STAFF_SIGNER_ID);

    const session = first.coordinator.exportPending(pending);
    expect(session).toMatchObject({
      schema: "MJKTIX-ISSUANCE-SESSION",
      version: 1,
      signerProofs: expect.arrayContaining([
        expect.objectContaining({ signerId: AUTHORITY_SIGNER_ID, purpose: "ticket-authority" }),
        expect.objectContaining({ signerId: ISSUER_SIGNER_ID, purpose: "ticket-issuer" }),
        expect.objectContaining({ signerId: STAFF_SIGNER_ID, purpose: "staff-cosign" }),
      ]),
    });
    const serializedSession = JSON.stringify(session);
    expect(serializedSession).not.toMatch(/-----BEGIN [A-Z ]*PRIVATE KEY-----/i);
    expect(serializedSession).not.toContain(PASSPHRASE);
    for (const mnemonic of generatedMnemonics) {
      expect(serializedSession).not.toContain(mnemonic);
    }
    expect(findSecretFieldPaths(session)).toEqual([]);

    const resumed = await createCoordinator("explicit", first.provider);
    const restored = await resumed.coordinator.restorePending(session);
    expect(restored.collectedProofs.map((proof) => proof.signerId)).toEqual(
      expect.arrayContaining([AUTHORITY_SIGNER_ID, ISSUER_SIGNER_ID, STAFF_SIGNER_ID]),
    );

    const withHolder = await resumed.coordinator.collectSignature(restored, HOLDER_SIGNER_ID);
    const ticket = await resumed.coordinator.finalize(withHolder);
    expect(ticket.proofs.signerProofs.map((proof) => proof.role)).toEqual(
      expect.arrayContaining(["authority", "issuer", "staff", "holder"]),
    );
  });

  it("rejects a tampered persisted signer reference instead of trusting session JSON", async () => {
    const first = await createCoordinator();
    const pending = await first.coordinator.issue(first.draft);
    const session = first.coordinator.exportPending(pending);
    const authorityReference = session.signerProofs.find((reference) =>
      reference.signerId === AUTHORITY_SIGNER_ID,
    )!;
    const alternateFingerprint = session.signerProofs.find((reference) =>
      reference.signerId !== AUTHORITY_SIGNER_ID,
    )!.keyFingerprint;
    const tampered = {
      ...session,
      signerProofs: session.signerProofs.map((reference) =>
        reference.signerId === AUTHORITY_SIGNER_ID
          ? { ...reference, keyFingerprint: alternateFingerprint }
          : reference,
      ),
    };
    await expect(first.coordinator.restorePending(tampered)).rejects.toMatchObject({
      code: "UNTRUSTED_AUTHORITY",
    });
    expect(authorityReference).toBeDefined();
  });

  it("rejects a reproducible seeded campaign of malformed issuance-session checkpoints", async () => {
    const first = await createCoordinator();
    const pending = await first.coordinator.issue(first.draft);
    const session = first.coordinator.exportPending(pending);

    const attacks: Array<(candidate: Record<string, unknown>, sample: number) => void> = [
      (candidate) => { candidate.schema = "MJKTIX-ISSUANCE-SESSION/2"; },
      (candidate, sample) => { candidate.version = sample + 2; },
      (candidate) => { candidate.issuedAt = "not-a-canonical-timestamp"; },
      (candidate) => { candidate.draft = null; },
      (candidate) => { candidate.signatureEnvelope = null; },
      (candidate) => { candidate.signerProofs = []; },
      (candidate) => { candidate.signerProofs = null; },
      (candidate) => { candidate.signerProofs = new Array(129).fill(null); },
      (candidate) => { candidate.extraField = "unexpected"; },
      (candidate) => {
        const references = candidate.signerProofs as unknown[];
        candidate.signerProofs = [references[0], references[0]];
      },
    ];
    const next = createSeededRandom(0x1a5510ca);
    const attackOrder = attacks.map((_, index) => index);
    for (let index = attackOrder.length - 1; index > 0; index -= 1) {
      const swapIndex = next() % (index + 1);
      const current = attackOrder[index]!;
      attackOrder[index] = attackOrder[swapIndex]!;
      attackOrder[swapIndex] = current;
    }

    for (let sample = 0; sample < 40; sample += 1) {
      const candidate = JSON.parse(JSON.stringify(session)) as Record<string, unknown>;
      const attackIndex = attackOrder[sample % attackOrder.length]!;
      attacks[attackIndex]!(candidate, sample);
      await expect(first.coordinator.restorePending(candidate)).rejects.toBeInstanceOf(MajikTicketError);
    }
  });

});
