import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import { KeyId, MajikKey } from "@majikah/majik-key";
import {
  MajikSignatureEnvelopeV2,
  MajikSignatureRecordV2,
  bytesToBase64,
} from "@majikah/majik-signature";
import type { ExpectedSignerV2 } from "@majikah/majik-signature";
import type { TicketHolderPolicy } from "../../src/core/domain/policy.js";
import type { TicketSignerIdentity } from "../../src/core/domain/types.js";
import type { TicketUsagePolicy } from "../../src/core/domain/validity.js";
import type { EventTicketProfileDataV2 } from "../../src/core/domain/profiles.js";
import type { AuthorityContextReference, TicketSupersessionReference } from "../../src/core/domain/types.js";
import {
  EventTicket,
  FinalizedTicket,
} from "../../src/core/domain/ticket-document.js";
import {
  MAJIK_TICKET_ERROR,
  OperationNotImplementedError,
} from "../../src/core/errors/errors.js";
import {
  parseAuthorityId,
  parseAuthorityKeyId,
  parseEventId,
  parseIssuerId,
  parseRedemptionId,
  parseSignerId,
  parseTicketId,
  parseVerifierId,
  type IdentifierProvider,
} from "../../src/core/identity/ids.js";
import { MajikKeySigningProvider } from "../../src/adapters/majik-key-signing-provider.js";
import { MajikKeyRedemptionReceiptSigner } from "../../src/adapters/majik-key-redemption-receipt-signer.js";
import { MajikTicketRedemptionReceiptVerifier } from "../../src/core/services/redemption-receipt-verifier.js";
import type { MajikKeySignerBinding } from "../../src/adapters/majik-key-signing-provider.js";
import type { AuthoritySignerRosterSnapshot } from "../../src/core/ports/authority-manifest.js";
import { createAuthoritySignerRosterDigest } from "../../src/core/ports/authority-manifest.js";
import type { ClockProvider } from "../../src/core/ports/clock.js";
import type {
  RedemptionConsumeRequest,
  RedemptionReceiptFactory,
  RedemptionStore,
} from "../../src/core/ports/redemption-store.js";
import type { TrustResolver } from "../../src/core/ports/trust.js";
import type { TicketStatusResolver } from "../../src/core/ports/ticket-status.js";
import type { AuthorityContextResolver } from "../../src/core/ports/authority-context.js";
import type { TicketEligibilityEvaluator } from "../../src/core/ports/eligibility.js";
import type {
  FailedTicketVerificationResult,
  TicketVerificationResult,
  ValidTicketVerificationResult,
  TicketAuthorizationResult,
} from "../../src/core/domain/results.js";
import { MajikTicket } from "../../src/core/majik-ticket.js";
import { buildCanonicalTicketPayloadDigest } from "../../src/core/protocol/v1/wire.js";
import { MajikTicketFactory } from "../../src/core/services/factory.js";
import { MajikTicketIssuanceCoordinator } from "../../src/core/services/issuance-coordinator.js";
import { MajikTicketIssuer } from "../../src/core/services/issuer.js";
import { MajikTicketRedeemer } from "../../src/core/services/redeemer.js";
import { MajikTicketVerifier, MajikTicketVerificationService, MAX_TICKET_CLOCK_SKEW_TOLERANCE_MS } from "../../src/core/services/verifier.js";
import type { MajikTicketVerificationServiceOptions } from "../../src/core/services/verifier.js";
import type { TicketVerifierPort } from "../../src/core/services/verifier.js";

const PASSPHRASE = "MajikTicket-E2E-Test-Only!";
const INITIAL_NOW = "2026-12-22T08:00:00.000Z";
const EXPIRES_AT = "2027-01-01T00:00:00.000Z";
const EVENT_A_ID = parseEventId("123e4567-e89b-42d3-a456-426614174001");
const EVENT_B_ID = parseEventId("123e4567-e89b-42d3-a456-426614174099");
const REQUIRED_ALGORITHMS = [KeyId.ED25519, KeyId.ML_DSA_87] as const;

const AUTHORITY_ID = parseAuthorityId("e2e-ticket-authority");
const ISSUER_ID = parseIssuerId("e2e-ticket-issuer");
const AUTHORITY_SIGNER_ID = parseSignerId("e2e-authority-signer");
const ISSUER_SIGNER_ID = parseSignerId("e2e-issuer-signer");
const STAFF_SIGNER_ID = parseSignerId("e2e-staff-signer");
const AUTHORITY_KEY_ID = parseAuthorityKeyId("e2e-authority-key");
const ISSUER_KEY_ID = parseAuthorityKeyId("e2e-issuer-key");
const STAFF_KEY_ID = parseAuthorityKeyId("e2e-staff-key");
const HOLDER_SIGNER_ID = parseSignerId("e2e-holder-signer");
const HOLDER_KEY_ID = parseAuthorityKeyId("e2e-holder-key");
const RECEIPT_SIGNER_ID = parseSignerId("e2e-receipt-signer");
const RECEIPT_KEY_ID = parseAuthorityKeyId("e2e-receipt-key");

let authorityKey: MajikKey | undefined;
let issuerKey: MajikKey | undefined;
let staffKey: MajikKey | undefined;
let holderKey: MajikKey | undefined;
let receiptKey: MajikKey | undefined;

beforeAll(async () => {
  const mnemonics = await Promise.all([
    MajikKey.generateMnemonic(128, "en"),
    MajikKey.generateMnemonic(128, "en"),
    MajikKey.generateMnemonic(128, "en"),
    MajikKey.generateMnemonic(128, "en"),
    MajikKey.generateMnemonic(128, "en"),
  ]);
  [authorityKey, issuerKey, staffKey, holderKey, receiptKey] = await Promise.all([
    MajikKey.create(mnemonics[0]!, PASSPHRASE, "MajikTicket E2E authority"),
    MajikKey.create(mnemonics[1]!, PASSPHRASE, "MajikTicket E2E issuer"),
    MajikKey.create(mnemonics[2]!, PASSPHRASE, "MajikTicket E2E staff"),
    MajikKey.create(mnemonics[3]!, PASSPHRASE, "MajikTicket E2E holder"),
    MajikKey.create(mnemonics[4]!, PASSPHRASE, "MajikTicket E2E receipt signer"),
  ]);
});

afterAll(() => {
  authorityKey?.lock();
  issuerKey?.lock();
  staffKey?.lock();
  holderKey?.lock();
  receiptKey?.lock();
});

function createReceiptSigner(): MajikKeyRedemptionReceiptSigner {
  return new MajikKeyRedemptionReceiptSigner({
    key: receiptKey!,
    identity: {
      signerId: RECEIPT_SIGNER_ID,
      keyId: RECEIPT_KEY_ID,
      keyFingerprint: receiptKey!.fingerprint,
      algorithms: REQUIRED_ALGORITHMS,
    },
  });
}

function expectedReceiptSigner(): ExpectedSignerV2 {
  return {
    signerId: receiptKey!.fingerprint,
    keys: REQUIRED_ALGORITHMS.map((id) => ({
      id,
      publicKey: bytesToBase64(receiptKey!.getPublicKey(id)),
    })),
  };
}

interface LifecycleHarnessOptions {
  readonly staffMode?: "none" | "explicit";
  readonly expiresAt?: string;
  readonly notBefore?: string;
  readonly usage?: TicketUsagePolicy;
  readonly holderPolicy?: TicketHolderPolicy;
  readonly authorityContext?: AuthorityContextReference;
  readonly supersedes?: TicketSupersessionReference;
  /** Event identity embedded in the signed event-entry profile claims. */
  readonly eventId?: ReturnType<typeof parseEventId>;
  readonly profileVersion?: 1 | 2;
  readonly eventProfileData?: EventTicketProfileDataV2;
}

async function createHarness(options: LifecycleHarnessOptions = {}) {
  let currentTime = INITIAL_NOW;
  const clock: ClockProvider = {
    now: () => new Date(currentTime),
  };
  const setNow = (value: string) => {
    currentTime = value;
  };

  const provider = new MajikKeySigningProvider({
    signers: [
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
        signerId: HOLDER_SIGNER_ID,
        keyId: HOLDER_KEY_ID,
        role: "holder",
        key: holderKey!,
        algorithms: REQUIRED_ALGORITHMS,
        holderRef: "e2e-holder",
      },
    ] satisfies MajikKeySignerBinding[],
    authorities: [{ authorityId: AUTHORITY_ID, signerId: AUTHORITY_SIGNER_ID }],
  });

  const resolved = await Promise.all([
    provider.resolveSigner(AUTHORITY_SIGNER_ID),
    provider.resolveSigner(ISSUER_SIGNER_ID),
    provider.resolveSigner(STAFF_SIGNER_ID),
  ]);
  const signerIdentities: TicketSignerIdentity[] = resolved.map((identity) => {
    if (!identity) {
      throw new Error("E2E fixture could not resolve a configured signer.");
    }
    return identity;
  });

  const rosterBase = {
    authorityId: AUTHORITY_ID,
    version: "e2e-roster-v1",
    issuedAt: "2026-12-21T00:00:00.000Z",
    expiresAt: "2028-01-01T00:00:00.000Z",
    signers: signerIdentities,
    groups: [],
  };
  const roster: AuthoritySignerRosterSnapshot = {
    ...rosterBase,
    digest: createAuthoritySignerRosterDigest(rosterBase),
  };

  const trustResolver: TrustResolver = {
    resolveAuthority: async (authorityId) => {
      const authority = await provider.resolveAuthority(authorityId);
      return authority
        ? { status: "trusted", authority }
        : { status: "missing", reason: "E2E authority fixture is not provisioned." };
    },
    resolveSigner: async (_authorityId, signerId) => {
      const signer = await provider.resolveSigner(signerId);
      return signer
        ? { status: "trusted", signer }
        : { status: "missing", reason: "E2E signer fixture is not provisioned." };
    },
  };

  const coordinator = new MajikTicketIssuanceCoordinator({
    signerProvider: provider,
    authorityProvider: provider,
    trustResolver,
    rosterResolver: {
      resolveRoster: async () => ({ status: "authenticated", roster }),
    },
    holderSignerResolver: provider,
    clock,
  });
  const factory = new MajikTicketFactory({ clock });
  const sdk = new MajikTicket({
    factory,
    issuer: new MajikTicketIssuer(coordinator),
  });

  const draft = sdk.createDraft({
    authorityId: AUTHORITY_ID,
    issuerId: ISSUER_ID,
    profile: { id: "event-entry", version: options.profileVersion ?? 1 },
    profileData: options.eventProfileData ?? {
      eventId: options.eventId ?? EVENT_A_ID,
      scheduleRevisionAtIssue: 1,
      admissionClass: "general",
    },
    validity: {
      ...(options.notBefore !== undefined ? { notBefore: options.notBefore } : {}),
      expiresAt: options.expiresAt ?? EXPIRES_AT,
    },
    usage: options.usage ?? { mode: "single" },
    signingPolicy: {
      authoritySignerId: AUTHORITY_SIGNER_ID,
      issuerSignerId: ISSUER_SIGNER_ID,
      authorityKeyId: AUTHORITY_KEY_ID,
      issuerKeyId: ISSUER_KEY_ID,
      roster: { version: roster.version, digest: roster.digest },
      requiredAlgorithms: [...REQUIRED_ALGORITHMS],
      staff: options.staffMode === "explicit"
        ? { mode: "explicit", requiredSignerIds: [STAFF_SIGNER_ID] }
        : { mode: "none" },
    },
    ...(options.holderPolicy !== undefined ? { holderPolicy: options.holderPolicy } : {}),
    ...(options.authorityContext !== undefined ? { authorityContext: options.authorityContext } : {}),
    ...(options.supersedes !== undefined ? { supersedes: options.supersedes } : {}),
    extensions: [{
      namespace: "example.majikah.e2e",
      name: "fixture",
      version: 1,
      critical: false,
      value: { scenario: "lifecycle" },
    }],
  });

  return { sdk, draft, clock, setNow, provider, coordinator, roster, trustResolver };
}


function createOfflineVerifier(
  harness: Awaited<ReturnType<typeof createHarness>>,
  overrides: Partial<MajikTicketVerificationServiceOptions> = {},
): MajikTicketVerificationService {
  const statusResolver: TicketStatusResolver = overrides.statusResolver ?? {
    resolveStatus: async (authorityId, ticketId, now) => ({
      status: "active",
      authorityId,
      ticketId,
      statusVersion: "e2e-status-v1",
      checkedAt: now,
      validUntil: "2028-01-01T00:00:00.000Z",
    }),
  };
  const rosterResolver = overrides.rosterResolver ?? {
    resolveRoster: async () => ({ status: "authenticated" as const, roster: harness.roster }),
  };
  return new MajikTicketVerificationService({
    trustResolver: harness.trustResolver,
    rosterResolver,
    statusResolver,
    holderSignerResolver: harness.provider,
    clock: harness.clock,
    ...overrides,
  });
}

async function issueCompleteTicket(options: LifecycleHarnessOptions = {}) {
  const harness = await createHarness(options);
  let pending = await harness.sdk.issuer.issue(harness.draft);
  if (options.staffMode === "explicit") {
    pending = await harness.sdk.issuer.collectSignature(pending, STAFF_SIGNER_ID);
  }
  if (
    options.holderPolicy?.mode === "bound" &&
    options.holderPolicy.acceptance === "required"
  ) {
    pending = await harness.sdk.issuer.collectSignature(pending, HOLDER_SIGNER_ID);
  }
  const ticket = await harness.sdk.issuer.finalize(pending);
  return { ...harness, ticket };
}


/**
 * Create an independently provisioned event owner using distinct authority
 * and issuer key material for cross-owner substitution tests.
 */
async function issueIndependentOwnerTicket(eventId: ReturnType<typeof parseEventId>) {
  const [authorityMnemonic, issuerMnemonic] = await Promise.all([
    MajikKey.generateMnemonic(128, "en"),
    MajikKey.generateMnemonic(128, "en"),
  ]);
  const authorityKey = await MajikKey.create(
    authorityMnemonic,
    PASSPHRASE,
    "MajikTicket E2E independent owner authority",
  );
  const issuerKey = await MajikKey.create(
    issuerMnemonic,
    PASSPHRASE,
    "MajikTicket E2E independent owner issuer",
  );

  const authorityId = parseAuthorityId("e2e-independent-owner-authority");
  const issuerId = parseIssuerId("e2e-independent-owner-issuer");
  const authoritySignerId = parseSignerId("e2e-independent-owner-authority-signer");
  const issuerSignerId = parseSignerId("e2e-independent-owner-issuer-signer");
  const authorityKeyId = parseAuthorityKeyId("e2e-independent-owner-authority-key");
  const issuerKeyId = parseAuthorityKeyId("e2e-independent-owner-issuer-key");
  let currentTime = INITIAL_NOW;
  const clock: ClockProvider = { now: () => new Date(currentTime) };
  const setNow = (value: string) => { currentTime = value; };

  const provider = new MajikKeySigningProvider({
    signers: [
      {
        signerId: authoritySignerId,
        keyId: authorityKeyId,
        role: "authority",
        key: authorityKey,
        algorithms: REQUIRED_ALGORITHMS,
        principalId: authorityId,
      },
      {
        signerId: issuerSignerId,
        keyId: issuerKeyId,
        role: "issuer",
        key: issuerKey,
        algorithms: REQUIRED_ALGORITHMS,
        principalId: issuerId,
      },
    ],
    authorities: [{ authorityId, signerId: authoritySignerId }],
  });

  const authorityIdentity = await provider.resolveSigner(authoritySignerId);
  const issuerIdentity = await provider.resolveSigner(issuerSignerId);
  if (!authorityIdentity || !issuerIdentity) {
    authorityKey.lock();
    issuerKey.lock();
    throw new Error("Independent-owner E2E fixture could not resolve its signer identities.");
  }

  const rosterBase = {
    authorityId,
    version: "e2e-independent-owner-roster-v1",
    issuedAt: "2026-12-21T00:00:00.000Z",
    expiresAt: "2028-01-01T00:00:00.000Z",
    signers: [authorityIdentity, issuerIdentity],
    groups: [],
  };
  const roster: AuthoritySignerRosterSnapshot = {
    ...rosterBase,
    digest: createAuthoritySignerRosterDigest(rosterBase),
  };
  const trustResolver: TrustResolver = {
    resolveAuthority: async (requestedAuthorityId) => {
      const authority = await provider.resolveAuthority(requestedAuthorityId);
      return authority
        ? { status: "trusted", authority }
        : { status: "missing", reason: "Independent-owner authority is not provisioned." };
    },
    resolveSigner: async (_requestedAuthorityId, signerId) => {
      const signer = await provider.resolveSigner(signerId);
      return signer
        ? { status: "trusted", signer }
        : { status: "missing", reason: "Independent-owner signer is not provisioned." };
    },
  };
  const rosterResolver = {
    resolveRoster: async () => ({ status: "authenticated" as const, roster }),
  };
  const coordinator = new MajikTicketIssuanceCoordinator({
    signerProvider: provider,
    authorityProvider: provider,
    trustResolver,
    rosterResolver,
    clock,
  });
  const factory = new MajikTicketFactory({ clock });
  const sdk = new MajikTicket({
    factory,
    issuer: new MajikTicketIssuer(coordinator),
  });
  const draft = sdk.createDraft({
    authorityId,
    issuerId,
    profile: { id: "event-entry", version: 1 },
    profileData: {
      eventId,
      scheduleRevisionAtIssue: 1,
      admissionClass: "general",
    },
    validity: { expiresAt: EXPIRES_AT },
    usage: { mode: "single" },
    signingPolicy: {
      authoritySignerId,
      issuerSignerId,
      authorityKeyId,
      issuerKeyId,
      roster: { version: roster.version, digest: roster.digest },
      requiredAlgorithms: [...REQUIRED_ALGORITHMS],
      staff: { mode: "none" },
    },
  });
  const pending = await sdk.issuer.issue(draft);
  const ticket = await sdk.issuer.finalize(pending);
  return {
    sdk,
    draft,
    ticket,
    clock,
    setNow,
    provider,
    coordinator,
    roster,
    trustResolver,
    close: () => {
      authorityKey.lock();
      issuerKey.lock();
    },
  };
}

describe("MajikTicket lifecycle E2E", () => {
  it("issues, serializes, parses, and verifies an event-entry@2 entitlement", async () => {
    const eventProfileData: EventTicketProfileDataV2 = {
      eventId: EVENT_A_ID,
      scheduleRevisionAtIssue: 2,
      attendanceMode: "hybrid",
      access: {
        mode: "dates",
        timeZone: "Asia/Manila",
        dates: ["2027-04-01", "2027-04-02"],
      },
      partySize: 2,
      admissionClass: "general",
      section: "B",
      seatAssignments: ["B-01", "B-02"],
      inclusions: [
        {
          inclusionId: "meal",
          itemRef: "catalog:meal",
          quantity: 2,
          source: { mode: "included" },
          redemption: { mode: "per-date", dates: ["2027-04-01"] },
        },
        {
          inclusionId: "sponsor-gift",
          itemRef: "catalog:gift",
          quantity: 1,
          source: { mode: "giveaway", campaignRef: "campaign:sponsor" },
          redemption: { mode: "once" },
        },
        {
          inclusionId: "workshop",
          itemRef: "catalog:workshop-kit",
          quantity: 1,
          source: { mode: "paid-addon", purchaseRef: "order-line:workshop" },
          redemption: { mode: "per-date", dates: ["2027-04-02"] },
        },
      ],
    };
    const harness = await createHarness({
      profileVersion: 2,
      eventProfileData,
      expiresAt: "2027-04-02T23:59:59.999Z",
    });
    const pending = await harness.sdk.issuer.issue(harness.draft);
    const finalized = await harness.sdk.issuer.finalize(pending);

    const bytes = await harness.sdk.serialize(finalized);
    const parsed = await harness.sdk.parse(bytes);

    expect(parsed.profile).toEqual({ id: "event-entry", version: 2, critical: true });
    expect(parsed.profileData).toEqual(eventProfileData);
    await expect(createOfflineVerifier(harness).verify(parsed)).resolves.toMatchObject({
      status: "valid",
      eligible: true,
    });

    const json = harness.sdk.serializeJSON(finalized);
    const parsedJson = harness.sdk.parseJSON(json);
    expect(parsedJson.profile).toEqual({ id: "event-entry", version: 2, critical: true });
    expect(parsedJson.profileData).toEqual(eventProfileData);
    await expect(createOfflineVerifier(harness).verify(parsedJson)).resolves.toMatchObject({
      status: "valid",
      eligible: true,
    });
  });
  it("creates drafts for every built-in profile with unique UUIDv4 ticket IDs", async () => {
    const { sdk, draft } = await createHarness();
    const common = {
      authorityId: draft.authorityId,
      issuerId: draft.issuerId,
      validity: { expiresAt: EXPIRES_AT },
      usage: { mode: "single" as const },
      signingPolicy: draft.signingPolicy,
    };

    const drafts = [
      draft,
      sdk.createDraft({
        ...common,
        profile: { id: "queue", version: 1 },
        profileData: { queueId: "queue-01", serviceId: "service-01", claimNumber: "Q-104" },
      }),
      sdk.createDraft({
        ...common,
        profile: { id: "boarding", version: 1 },
        profileData: {
          carrierId: "carrier-01",
          journeyId: "journey-01",
          origin: "MNL",
          destination: "CEB",
          departureAt: "2026-12-23T09:00:00.000Z",
          seat: "12A",
        },
      }),
      sdk.createDraft({
        ...common,
        profile: { id: "reservation", version: 1 },
        profileData: {
          resourceId: "room-01",
          startsAt: "2026-12-23T09:00:00.000Z",
          endsAt: "2026-12-23T10:00:00.000Z",
          locationRef: "building-a",
        },
      }),
      sdk.createDraft({
        ...common,
        profile: { id: "claim", version: 1 },
        profileData: {
          itemRef: "order-01",
          collectionLocation: "counter-01",
          claimWindow: {
            startsAt: "2026-12-23T09:00:00.000Z",
            endsAt: "2026-12-23T10:00:00.000Z",
          },
        },
      }),
      sdk.createDraft({
        ...common,
        profile: { id: "access-pass", version: 1 },
        profileData: {
          facilityId: "facility-01",
          zoneIds: ["north", "south"],
          accessWindow: {
            startsAt: "2026-12-23T09:00:00.000Z",
            endsAt: "2026-12-23T10:00:00.000Z",
          },
        },
      }),
    ];

    expect(drafts.map((value) => value.profile.id)).toEqual([
      "event-entry",
      "queue",
      "boarding",
      "reservation",
      "claim",
      "access-pass",
    ]);
    const ticketIds = drafts.map((value) => value.ticketId);
    expect(new Set(ticketIds).size).toBe(6);
    for (const id of ticketIds) {
      expect(id).toMatch(/^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/);
    }
    expect(draft.holderPolicy).toEqual({ mode: "bearer", acceptance: "none" });
    expect(draft.transferPolicy).toEqual({ mode: "non-transferable" });
    expect(draft.extensions).toHaveLength(1);
    expect(Object.isFrozen(draft)).toBe(true);
    expect(Object.isFrozen(draft.toSnapshot())).toBe(true);
    expect(Object.isFrozen(draft.profileData)).toBe(true);
    expect("proofs" in draft).toBe(false);
  });

  it("accepts all usage modes and rejects invalid expiry, not-before, and usage claims", async () => {
    const { sdk, draft } = await createHarness();
    const common = draft.toSnapshot();

    const acceptedPolicies: readonly TicketUsagePolicy[] = [
      { mode: "single" },
      { mode: "limited", maxRedemptions: 3 },
      { mode: "unlimited" },
    ];
    for (const usage of acceptedPolicies) {
      expect(() => sdk.createDraft({ ...common, usage } as never)).not.toThrow();
    }

    expect(() => sdk.createDraft({
      ...common,
      validity: { expiresAt: draft.createdAt },
    } as never)).toThrow(/expiresAt must be later than the draft creation time/);

    expect(() => sdk.createDraft({
      ...common,
      validity: { notBefore: EXPIRES_AT, expiresAt: EXPIRES_AT },
    } as never)).toThrow(/notBefore must be earlier than expiresAt/);

    expect(() => sdk.createDraft({
      ...common,
      usage: { mode: "limited", maxRedemptions: 0 },
    } as never)).toThrow();
  });

  it("rejects unknown critical profiles instead of silently treating them as a built-in profile", async () => {
    const { sdk, draft } = await createHarness();
    expect(() => sdk.createDraft({
      ...draft.toSnapshot(),
      profile: { id: "example.invalid/unknown-ticket", version: 1 },
      profileData: { arbitrary: true },
    } as never)).toThrow();
  });

  it("issues with real hybrid signatures, enforces staff collection, seals, attests, and round-trips CBOR and JSON", async () => {
    const { sdk, draft } = await createHarness({ staffMode: "explicit" });
    const pending = await sdk.issuer.issue(draft);

    expect(pending.status).toBe("pending");
    expect(pending.missingSignerIds).toEqual([STAFF_SIGNER_ID]);
    expect(pending.collectedProofs.map((proof) => proof.purpose)).toEqual([
      "ticket-authority",
      "ticket-issuer",
    ]);
    await expect(sdk.issuer.finalize(pending)).rejects.toMatchObject({
      code: MAJIK_TICKET_ERROR.MISSING_REQUIRED_SIGNATURE,
    });

    const complete = await sdk.issuer.collectSignature(pending, STAFF_SIGNER_ID);
    expect(complete.missingSignerIds).toEqual([]);
    const ticket = await sdk.issuer.finalize(complete);

    expect(ticket).toBeInstanceOf(FinalizedTicket);
    expect(ticket.trustState).toBe("unverified");
    expect(ticket.ticketId).toBe(draft.ticketId);
    expect(ticket.validity.expiresAt).toBe(EXPIRES_AT);
    expect(ticket.proofs.signerProofs.map((proof) => proof.role).sort()).toEqual([
      "authority",
      "issuer",
      "staff",
    ]);
    expect(ticket.proofs.holderAcceptance).toBeUndefined();

    const envelope = ticket.proofs.signatureEnvelope.value as MajikSignatureEnvelopeV2;
    expect(envelope).toBeInstanceOf(MajikSignatureEnvelopeV2);
    expect(envelope.verifyPolicyIntegrity().valid).toBe(true);
    expect(envelope.verifySeal().valid).toBe(true);
    expect(envelope.signatures).toHaveLength(3);
    expect(envelope.signatures.every((record) =>
      record.validUntil === EXPIRES_AT &&
      record.algorithms.length === REQUIRED_ALGORITHMS.length &&
      REQUIRED_ALGORITHMS.every((algorithm) => record.algorithms.includes(algorithm)),
    )).toBe(true);

    const attestation = ticket.proofs.finalizationAttestation.value as MajikSignatureRecordV2;
    expect(attestation).toBeInstanceOf(MajikSignatureRecordV2);
    expect(attestation.validUntil).toBe(EXPIRES_AT);
    expect(ticket.proofs.finalizationAttestationSigner.signerId).toBe(AUTHORITY_SIGNER_ID);

    const encoded = await sdk.serialize(ticket);
    const parsed = await sdk.parse(encoded);
    expect(parsed).toBeInstanceOf(EventTicket);
    expect(parsed.ticketId).toBe(ticket.ticketId);
    expect(parsed.validity).toEqual(ticket.validity);
    expect(parsed.trustState).toBe("unverified");
    await expect(sdk.serialize(parsed)).resolves.toEqual(encoded);

    const jsonText = JSON.stringify(sdk.serializeJSON(ticket));
    expect(typeof jsonText).toBe("string");
    const parsedJson = sdk.parseJSONText(jsonText);
    expect(parsedJson.ticketId).toBe(ticket.ticketId);
    expect(parsedJson.trustState).toBe("unverified");
    await expect(sdk.serialize(parsedJson)).resolves.toEqual(encoded);
  });

  it("rejects an unauthorized signer and prevents reuse of an already-consumed pending handle", async () => {
    const { sdk, draft } = await createHarness({ staffMode: "explicit" });
    const pending = await sdk.issuer.issue(draft);

    await expect(sdk.issuer.collectSignature(pending, ISSUER_SIGNER_ID)).rejects.toMatchObject({
      code: MAJIK_TICKET_ERROR.UNAUTHORIZED_ISSUER,
    });

    const next = await sdk.issuer.collectSignature(pending, STAFF_SIGNER_ID);
    await expect(sdk.issuer.collectSignature(pending, STAFF_SIGNER_ID)).rejects.toThrow();
    await expect(sdk.issuer.collectSignature(next, STAFF_SIGNER_ID)).rejects.toMatchObject({
      code: MAJIK_TICKET_ERROR.SIGNER_POLICY_NOT_SATISFIED,
    });
    await expect(sdk.issuer.finalize(next)).resolves.toBeInstanceOf(FinalizedTicket);
  });

  it("allows the final required signature immediately before expiry", async () => {
    const { sdk, draft, setNow } = await createHarness({ staffMode: "explicit" });
    const pending = await sdk.issuer.issue(draft);
    setNow("2026-12-31T23:59:59.999Z");

    const withStaff = await sdk.issuer.collectSignature(pending, STAFF_SIGNER_ID);
    const ticket = await sdk.issuer.finalize(withStaff);
    expect(ticket.validity.expiresAt).toBe(EXPIRES_AT);
    expect(ticket.proofs.finalizationAttestation.value).toBeInstanceOf(MajikSignatureRecordV2);
  });

  it("rejects issuance at the exact expiresAt boundary", async () => {
    const { sdk, draft, setNow } = await createHarness();
    setNow(EXPIRES_AT);

    await expect(sdk.issuer.issue(draft)).rejects.toThrow(/expiresAt must be later than issuedAt/);
  });

  it("rejects further signature collection at the exact expiresAt boundary", async () => {
    const { sdk, draft, setNow } = await createHarness({ staffMode: "explicit" });
    const pending = await sdk.issuer.issue(draft);
    setNow(EXPIRES_AT);

    await expect(sdk.issuer.collectSignature(pending, STAFF_SIGNER_ID)).rejects.toMatchObject({
      code: MAJIK_TICKET_ERROR.TICKET_EXPIRED,
    });
  });

  it("rejects finalization at the exact expiresAt boundary even when all proofs were collected earlier", async () => {
    const { sdk, draft, setNow } = await createHarness({ staffMode: "explicit" });
    const pending = await sdk.issuer.issue(draft);
    const complete = await sdk.issuer.collectSignature(pending, STAFF_SIGNER_ID);
    setNow(EXPIRES_AT);

    await expect(sdk.issuer.finalize(complete)).rejects.toMatchObject({
      code: MAJIK_TICKET_ERROR.TICKET_EXPIRED,
    });
  });


  it("bounds verifier clock-skew configuration to five minutes", async () => {
    const harness = await createHarness();
    const options = {
      trustResolver: harness.trustResolver,
      rosterResolver: { resolveRoster: async () => ({ status: "authenticated" as const, roster: harness.roster }) },
      statusResolver: {
        resolveStatus: async (authorityId: typeof AUTHORITY_ID, ticketId: ReturnType<typeof parseTicketId>, now: string) => ({
          status: "active" as const,
          authorityId,
          ticketId,
          statusVersion: "e2e-status-v1",
          checkedAt: now,
          validUntil: "2028-01-01T00:00:00.000Z",
        }),
      },
    };
    expect(MAX_TICKET_CLOCK_SKEW_TOLERANCE_MS).toBe(300_000);
    expect(() => new MajikTicketVerificationService({
      ...options,
      clockSkewToleranceMs: MAX_TICKET_CLOCK_SKEW_TOLERANCE_MS + 1,
    })).toThrow(RangeError);
  });

  it("cryptographically verifies the canonical payload, exact signer policy, seal, and authority attestation offline", async () => {
    const harness = await issueCompleteTicket({ staffMode: "explicit" });
    const verifier = createOfflineVerifier(harness);
    const result = await verifier.verify(harness.ticket);

    expect(result).toMatchObject({
      status: "valid",
      eligible: true,
      ticketId: harness.ticket.ticketId,
      authorityTrusted: true,
      contextFreshness: "current",
    });
    if (result.status === "valid") {
      expect(result.payloadDigest.equals(buildCanonicalTicketPayloadDigest(harness.ticket.toData()))).toBe(true);
      expect(result.satisfiedPurposes).toEqual([
        "staff-cosign",
        "ticket-authority",
        "ticket-issuer",
      ]);
    }
  });

  it("rejects a changed signed claim even when the original sealed proof bundle is retained", async () => {
    const harness = await issueCompleteTicket();
    const changed = new FinalizedTicket({
      ...harness.ticket.toData(),
      profileData: { ...harness.ticket.profileData, admissionClass: "vip" },
    } as never);
    const result = await createOfflineVerifier(harness).verify(changed);
    expect(result).toMatchObject({
      status: "invalid",
      eligible: false,
      reasonCode: MAJIK_TICKET_ERROR.INVALID_SIGNATURE,
    });
  });

  it("evaluates not-before and mandatory expiry boundaries with the injected clock", async () => {
    const future = await issueCompleteTicket({ notBefore: "2026-12-24T00:00:00.000Z" });
    const notYetValid = await createOfflineVerifier(future).verify(future.ticket);
    expect(notYetValid.status).toBe("not-yet-valid");

    const expired = await issueCompleteTicket();
    expired.setNow(EXPIRES_AT);
    const expiredResult = await createOfflineVerifier(expired).verify(expired.ticket);
    expect(expiredResult.status).toBe("expired");

    const futureDatedProof = await issueCompleteTicket();
    futureDatedProof.setNow(new Date(Date.parse(INITIAL_NOW) - 10 * 60 * 1000).toISOString());
    const beyondSkew = await createOfflineVerifier(futureDatedProof, {
      clockSkewToleranceMs: MAX_TICKET_CLOCK_SKEW_TOLERANCE_MS,
    }).verify(futureDatedProof.ticket);
    expect(beyondSkew).toMatchObject({
      status: "invalid",
      reasonCode: MAJIK_TICKET_ERROR.INVALID_SIGNATURE,
    });
  });


  it("rejects an attempted expiry extension and still expires the authentic ticket at its signed boundary", async () => {
    const harness = await issueCompleteTicket();
    const extendedExpiry = new EventTicket({
      ...harness.ticket.toData(),
      validity: {
        ...harness.ticket.validity,
        expiresAt: "2027-02-01T00:00:00.000Z",
      },
    } as never);

    const tampered = await createOfflineVerifier(harness).verify(extendedExpiry);
    expect(tampered).toMatchObject({
      status: "invalid",
      eligible: false,
    });

    harness.setNow(EXPIRES_AT);
    const authenticAtExpiry = await createOfflineVerifier(harness).verify(harness.ticket);
    expect(authenticAtExpiry).toMatchObject({
      status: "expired",
      eligible: false,
      reasonCode: MAJIK_TICKET_ERROR.TICKET_EXPIRED,
    });
  });

  it("fails closed on revoked, stale, and missing offline ticket-status evidence", async () => {
    const harness = await issueCompleteTicket();
    const revokedResolver: TicketStatusResolver = {
      resolveStatus: async (authorityId, ticketId, now) => ({
        status: "revoked", authorityId, ticketId, statusVersion: "status-v2",
        checkedAt: now, validUntil: "2028-01-01T00:00:00.000Z",
        revokedAt: "2026-12-22T07:00:00.000Z", reason: "Authority cancellation.",
      }),
    };
    const revoked = await createOfflineVerifier(harness, { statusResolver: revokedResolver }).verify(harness.ticket);
    expect(revoked).toMatchObject({ status: "revoked", eligible: false, reasonCode: MAJIK_TICKET_ERROR.TICKET_REVOKED });

    const staleResolver: TicketStatusResolver = {
      resolveStatus: async () => ({ status: "stale", reason: "The local status bundle has expired." }),
    };
    const stale = await createOfflineVerifier(harness, { statusResolver: staleResolver }).verify(harness.ticket);
    expect(stale).toMatchObject({ status: "indeterminate", eligible: false, contextFreshness: "stale" });

    const missingResolver: TicketStatusResolver = {
      resolveStatus: async () => ({ status: "missing", reason: "No status evidence is provisioned." }),
    };
    const missing = await createOfflineVerifier(harness, { statusResolver: missingResolver }).verify(harness.ticket);
    expect(missing).toMatchObject({ status: "indeterminate", eligible: false, contextFreshness: "missing" });

    const invalidResolver: TicketStatusResolver = {
      resolveStatus: async () => ({ status: "invalid", reason: "The cached status signature did not verify." }),
    };
    const invalid = await createOfflineVerifier(harness, { statusResolver: invalidResolver }).verify(harness.ticket);
    expect(invalid).toMatchObject({ status: "invalid", eligible: false, reasonCode: MAJIK_TICKET_ERROR.INVALID_TICKET });

    const unavailableResolver: TicketStatusResolver = {
      resolveStatus: async () => { throw new Error("Local status storage is unavailable."); },
    };
    const unavailable = await createOfflineVerifier(harness, { statusResolver: unavailableResolver }).verify(harness.ticket);
    expect(unavailable).toMatchObject({ status: "indeterminate", eligible: false, reasonCode: MAJIK_TICKET_ERROR.PROVIDER_UNAVAILABLE });
  });

  it("rejects a stolen bound-holder ticket when another authenticated presenter uses it, but remains holder-key portable", async () => {
    const holderPolicy: TicketHolderPolicy = {
      mode: "bound",
      holderRef: "e2e-holder",
      publicKeyFingerprint: holderKey!.fingerprint,
      acceptance: "required",
    };
    const harness = await issueCompleteTicket({ holderPolicy });
    expect(harness.ticket.proofs.holderAcceptance?.value).toBeInstanceOf(MajikSignatureRecordV2);
    expect(harness.ticket.proofs.signerProofs).toContainEqual(
      expect.objectContaining({
        signerId: HOLDER_SIGNER_ID,
        role: "holder",
        purpose: "holder-acceptance",
      }),
    );
    const verifier = createOfflineVerifier(harness);

    const withoutHolder = await verifier.verify(harness.ticket);
    expect(withoutHolder).toMatchObject({ status: "indeterminate", contextFreshness: "missing" });

    const wrongHolder = await verifier.verify(harness.ticket, {
      holderPublicKeyFingerprint: staffKey!.fingerprint,
    });
    expect(wrongHolder).toMatchObject({ status: "ineligible", reasonCode: MAJIK_TICKET_ERROR.TICKET_NOT_ELIGIBLE });

    const correctHolder = await verifier.verify(harness.ticket, {
      holderPublicKeyFingerprint: holderKey!.fingerprint,
    });
    expect(correctHolder.status).toBe("valid");

    // A second physical device presenting the same holder key is still the same
    // authenticated holder; this protocol binding is not hardware-device binding.
    const sameHolderOnAnotherDevice = await createOfflineVerifier(harness).verify(harness.ticket, {
      holderPublicKeyFingerprint: holderKey!.fingerprint,
    });
    expect(sameHolderOnAnotherDevice.status).toBe("valid");
  });


  it("documents that bearer-ticket copies can verify on separate devices without holder identity", async () => {
    const harness = await issueCompleteTicket();
    expect(harness.ticket.holderPolicy).toMatchObject({
      mode: "bearer",
      acceptance: "none",
    });

    const firstDevice = await createOfflineVerifier(harness).verify(harness.ticket);
    const secondDevice = await createOfflineVerifier(harness).verify(harness.ticket, {
      holderPublicKeyFingerprint: staffKey!.fingerprint,
    });

    expect(firstDevice.status).toBe("valid");
    expect(secondDevice.status).toBe("valid");
  });

  it("applies a newer authenticated reschedule without mutating the ticket's signed event claims", async () => {
    const reference: AuthorityContextReference = {
      authorityId: AUTHORITY_ID,
      profile: { id: "event-entry", version: 1 },
      revision: 1,
    };
    const harness = await issueCompleteTicket({ authorityContext: reference });
    const originalData = harness.ticket.toData();
    const originalDigest = buildCanonicalTicketPayloadDigest(originalData);
    const originalProfileData = originalData.profileData as {
      readonly eventId: ReturnType<typeof parseEventId>;
      readonly scheduleRevisionAtIssue: number;
    };
    const rescheduledValue = Object.freeze({
      eventId: originalProfileData.eventId,
      eventStatus: "rescheduled",
      scheduleRevision: 2,
      scheduledStart: "2026-12-29T09:00:00.000Z",
      scheduledEnd: "2026-12-29T11:00:00.000Z",
    });
    let observedAuthorityContext: unknown;
    const authorityContextResolver: AuthorityContextResolver = {
      resolve: async (expected) => ({
        status: "current",
        snapshot: {
          reference: { ...expected, revision: 2 },
          freshness: "current",
          issuedAt: "2026-12-21T12:00:00.000Z",
          effectiveAt: "2026-12-21T12:00:00.000Z",
          payload: { state: "active", value: rescheduledValue },
        },
      }),
    };
    const evaluator: TicketEligibilityEvaluator = {
      evaluate: async (ticket, context): Promise<TicketAuthorizationResult> => {
        observedAuthorityContext = context.authorityContext;
        return {
          status: "authorized",
          ticketId: ticket.ticketId,
          reasons: ["The authenticated rescheduled event context applies."],
        };
      },
    };

    const result = await createOfflineVerifier(harness, {
      authorityContextResolver,
      eligibilityEvaluator: evaluator,
    }).verify(harness.ticket);

    expect(result).toMatchObject({ status: "valid", eligible: true, contextFreshness: "current" });
    expect(observedAuthorityContext).toMatchObject({
      reference: { revision: 2 },
      payload: {
        state: "active",
        value: {
          eventStatus: "rescheduled",
          scheduleRevision: 2,
          scheduledStart: "2026-12-29T09:00:00.000Z",
          scheduledEnd: "2026-12-29T11:00:00.000Z",
        },
      },
    });
    expect(harness.ticket.toData()).toEqual(originalData);
    expect(harness.ticket.toData().profileData).toEqual(originalData.profileData);
    const finalProfileData = harness.ticket.toData().profileData as typeof originalProfileData;
    expect(finalProfileData.eventId).toBe(originalProfileData.eventId);
    expect(finalProfileData.scheduleRevisionAtIssue).toBe(1);
    expect(harness.ticket.authorityContext?.revision).toBe(1);
    expect(buildCanonicalTicketPayloadDigest(harness.ticket.toData()).equals(originalDigest)).toBe(true);
  });

  it("does not let an updated schedule extend the ticket's original signed expiresAt", async () => {
    const signedExpiry = EXPIRES_AT;
    const reference: AuthorityContextReference = {
      authorityId: AUTHORITY_ID,
      profile: { id: "event-entry", version: 1 },
      revision: 1,
    };
    const harness = await issueCompleteTicket({ authorityContext: reference });
    const rescheduledValue = Object.freeze({
      eventId: EVENT_A_ID,
      eventStatus: "rescheduled",
      revision: 2,
      startsAt: "2027-01-02T09:00:00.000Z",
    });
    const authorityContextResolver: AuthorityContextResolver = {
      resolve: async (expected) => ({
        status: "current",
        snapshot: {
          reference: { ...expected, revision: 2 },
          freshness: "current",
          issuedAt: "2026-12-21T12:00:00.000Z",
          effectiveAt: "2026-12-21T12:00:00.000Z",
          payload: { state: "active", value: rescheduledValue },
        },
      }),
    };
    const evaluator: TicketEligibilityEvaluator = {
      evaluate: async (ticket): Promise<TicketAuthorizationResult> => ({
        status: "authorized",
        ticketId: ticket.ticketId,
        reasons: ["The rescheduled event is still subject to the signed ticket expiry."],
      }),
    };
    const verifier = createOfflineVerifier(harness, {
      authorityContextResolver,
      eligibilityEvaluator: evaluator,
    });

    expect(rescheduledValue.startsAt > signedExpiry).toBe(true);
    expect((await verifier.verify(harness.ticket)).status).toBe("valid");
    expect(harness.ticket.validity.expiresAt).toBe(signedExpiry);

    harness.setNow(signedExpiry);
    expect(await verifier.verify(harness.ticket)).toMatchObject({
      status: "expired",
      eligible: false,
    });
    expect(harness.ticket.validity.expiresAt).toBe(signedExpiry);
  });

  it("evaluates independently resolved authority context and application eligibility separately from crypto verification", async () => {
    const reference: AuthorityContextReference = {
      authorityId: AUTHORITY_ID,
      profile: { id: "event-entry", version: 1 },
      revision: 1,
    };
    const harness = await issueCompleteTicket({ authorityContext: reference });
    const authorityContextResolver: AuthorityContextResolver = {
      resolve: async (expected) => ({
        status: "current",
        snapshot: {
          reference: expected,
          freshness: "current",
          issuedAt: "2026-12-21T00:00:00.000Z",
          effectiveAt: "2026-12-21T00:00:00.000Z",
          payload: { eventStatus: "scheduled", revision: 1 },
        },
      }),
    };
    const evaluator: TicketEligibilityEvaluator = {
      evaluate: async (ticket, context): Promise<TicketAuthorizationResult> => {
        if (context.callerContext === "wrong-gate") {
          return {
            status: "denied",
            ticketId: ticket.ticketId,
            reasonCode: MAJIK_TICKET_ERROR.TICKET_NOT_ELIGIBLE,
            reasons: ["Ticket is not valid for this gate."],
          };
        }
        return {
          status: "authorized",
          ticketId: ticket.ticketId,
          reasons: ["Profile and gate constraints are satisfied."],
        };
      },
    };
    const verifier = createOfflineVerifier(harness, { authorityContextResolver, eligibilityEvaluator: evaluator });

    const authorized = await verifier.verify(harness.ticket, { profileContext: "main-gate" });
    expect(authorized).toMatchObject({ status: "valid", contextFreshness: "current" });
    const denied = await verifier.verify(harness.ticket, { profileContext: "wrong-gate" });
    expect(denied).toMatchObject({ status: "ineligible", reasonCode: MAJIK_TICKET_ERROR.TICKET_NOT_ELIGIBLE });

    const forkedContextResolver: AuthorityContextResolver = {
      resolve: async () => ({ status: "forked", reason: "Two authenticated successors claim the same authority-context revision." }),
    };
    const forked = await createOfflineVerifier(harness, {
      authorityContextResolver: forkedContextResolver,
      eligibilityEvaluator: evaluator,
    }).verify(harness.ticket);
    expect(forked).toMatchObject({ status: "invalid", reasonCode: MAJIK_TICKET_ERROR.AUTHORITY_CONTEXT_FORKED });

    const missingContext = await createOfflineVerifier(harness, {
      authorityContextResolver: { resolve: async () => ({ status: "missing", reason: "No local context revision is provisioned." }) },
    }).verify(harness.ticket);
    expect(missingContext).toMatchObject({ status: "indeterminate", contextFreshness: "missing" });

    const incompleteContext = await createOfflineVerifier(harness, {
      authorityContextResolver: { resolve: async () => ({ status: "incomplete", reason: "A successor revision is missing.", missingRevisions: [2] }) },
    }).verify(harness.ticket);
    expect(incompleteContext).toMatchObject({ status: "indeterminate", contextFreshness: "incomplete" });

    const staleContext = await createOfflineVerifier(harness, {
      authorityContextResolver: { resolve: async (expected) => ({
        status: "stale",
        snapshot: {
          reference: expected,
          freshness: "stale",
          issuedAt: "2026-12-21T00:00:00.000Z",
          effectiveAt: "2026-12-21T00:00:00.000Z",
          payload: { eventStatus: "scheduled", revision: 1 },
        },
      }) },
    }).verify(harness.ticket);
    expect(staleContext).toMatchObject({ status: "indeterminate", contextFreshness: "stale" });

    const invalidContext = await createOfflineVerifier(harness, {
      authorityContextResolver: { resolve: async () => ({ status: "invalid", reason: "The context revision signature is invalid." }) },
    }).verify(harness.ticket);
    expect(invalidContext).toMatchObject({ status: "invalid" });
  });


  it("rejects an event-entry ticket when it is presented to a different event", async () => {
    const harness = await issueCompleteTicket({ eventId: EVENT_A_ID });
    const evaluator: TicketEligibilityEvaluator = {
      evaluate: async (ticket, context): Promise<TicketAuthorizationResult> => {
        const signedEventId = (ticket.profileData as { readonly eventId: string }).eventId;
        const targetEventId = (
          context.callerContext as { readonly eventId?: string } | undefined
        )?.eventId;
        if (targetEventId === signedEventId) {
          return {
            status: "authorized",
            ticketId: ticket.ticketId,
            reasons: ["The signed event ID matches the independently selected event."],
          };
        }
        return {
          status: "denied",
          ticketId: ticket.ticketId,
          reasonCode: MAJIK_TICKET_ERROR.TICKET_NOT_ELIGIBLE,
          reasons: ["The ticket was issued for a different event."],
        };
      },
    };
    const verifier = createOfflineVerifier(harness, { eligibilityEvaluator: evaluator });

    const correctEvent = await verifier.verify(harness.ticket, {
      profileContext: { eventId: EVENT_A_ID },
    });
    expect(correctEvent).toMatchObject({ status: "valid", eligible: true });

    const otherEvent = await verifier.verify(harness.ticket, {
      profileContext: { eventId: EVENT_B_ID },
    });
    expect(otherEvent).toMatchObject({
      status: "ineligible",
      eligible: false,
      reasonCode: MAJIK_TICKET_ERROR.TICKET_NOT_ELIGIBLE,
    });
  });

  it("rejects a valid payload or event claims injected from another organizer ticket", async () => {
    const firstOwner = await issueCompleteTicket({ eventId: EVENT_A_ID });
    const secondOwner = await issueIndependentOwnerTicket(EVENT_B_ID);
    try {
      const firstOwnerValid = await createOfflineVerifier(firstOwner).verify(firstOwner.ticket);
      const secondOwnerValid = await createOfflineVerifier(secondOwner).verify(secondOwner.ticket);
      expect(firstOwnerValid.status).toBe("valid");
      expect(secondOwnerValid.status).toBe("valid");
      expect(firstOwner.ticket.authorityId).not.toBe(secondOwner.ticket.authorityId);

      // A complete valid payload from organizer A cannot be paired with
      // organizer B's original proof bundle; its signer policy bindings differ.
      const completePayloadInjection = {
        ...firstOwner.ticket.toData(),
        proofs: secondOwner.ticket.proofs,
      };
      expect(() => new EventTicket(completePayloadInjection as never)).toThrow();

      // Substitute the other organizer's valid signed event claims while
      // preserving this organizer's authority, ticket ID and proof bundle.
      const injected = new EventTicket({
        ...secondOwner.ticket.toData(),
        profileData: firstOwner.ticket.profileData,
      } as never);
      const result = await createOfflineVerifier(secondOwner).verify(injected);
      expect(result).toMatchObject({
        status: "invalid",
        eligible: false,
        reasonCode: MAJIK_TICKET_ERROR.INVALID_SIGNATURE,
      });
    } finally {
      secondOwner.close();
    }
  });

  it("keeps consumer verification an explicit injected boundary and forwards expired outcomes", async () => {
    const { ticket } = await issueCompleteTicket();
    const unconfigured = new MajikTicket();
    await expect(unconfigured.verifier.verify(ticket)).rejects.toBeInstanceOf(
      OperationNotImplementedError,
    );

    const verifier: TicketVerifierPort = {
      verify: vi.fn(async (
        document: Parameters<TicketVerifierPort["verify"]>[0],
        context?: Parameters<TicketVerifierPort["verify"]>[1],
      ) => {
        const result: TicketVerificationResult = {
          status: "expired",
          eligible: false,
          ticketId: document.ticketId,
          verifiedAt: INITIAL_NOW,
          reasonCode: MAJIK_TICKET_ERROR.TICKET_EXPIRED,
          message: "The injected E2E verifier reports that the ticket has expired.",
        };
        return result;
      }),
    };
    const sdk = new MajikTicket({ verifier: new MajikTicketVerifier(verifier) });
    const context = { verifierId: "e2e-verifier" };
    const result = await sdk.verifier.verify(ticket, context);

    expect(result.status).toBe("expired");
    expect(result.eligible).toBe(false);
    expect(verifier.verify).toHaveBeenCalledWith(ticket, context);
  });
});

describe("MajikTicket redemption boundary E2E", () => {
  it("redeems only after a valid result for the same ticket and passes the signed usage policy to the store", async () => {
    const { ticket, clock } = await issueCompleteTicket({
      usage: { mode: "limited", maxRedemptions: 3 },
    });
    const requests: RedemptionConsumeRequest[] = [];
    const store: RedemptionStore = {
      consume: vi.fn(async (request: RedemptionConsumeRequest, createReceipt: RedemptionReceiptFactory) => {
        requests.push(request);
        const receipt = await createReceipt({ ordinal: 1, remainingUses: 2 });
        return { status: "redeemed" as const, ordinal: 1, remainingUses: 2, replayed: false, receipt };
      }),
    };
    const identifiers: IdentifierProvider = {
      createEventId: () => parseEventId("123e4567-e89b-42d3-a456-426614174002"),
      createTicketId: () => ticket.ticketId,
      createRedemptionId: () => parseRedemptionId("123e4567-e89b-42d3-a456-426614174003"),
    };
    const redeemer = new MajikTicketRedeemer({ store, clock, identifiers, receiptSigner: createReceiptSigner() });
    const sdk = new MajikTicket({ redeemer });
    const verification: ValidTicketVerificationResult = {
      status: "valid",
      eligible: true,
      ticketId: ticket.ticketId,
      payloadDigest: buildCanonicalTicketPayloadDigest(ticket.toData()),
      verifiedAt: INITIAL_NOW,
      authorityTrusted: true,
      contextFreshness: "current",
      satisfiedPurposes: ["ticket-authority", "ticket-issuer"],
    };

    const result = await sdk.redeemer!.redeem(
      ticket,
      verification,
      parseVerifierId("e2e-gate-scanner"),
    );

    expect(result).toMatchObject({
      status: "redeemed",
      ticketId: ticket.ticketId,
      remainingUses: 2,
    });
    expect(requests).toHaveLength(1);
    expect(requests[0]!.authorityId).toBe(ticket.authorityId);
    expect(requests[0]!.ticketDigest.equals(buildCanonicalTicketPayloadDigest(ticket.toData()))).toBe(true);
    expect(requests[0]!.validity).toEqual(ticket.validity);
    expect(requests[0]!.usage).toEqual({ mode: "limited", maxRedemptions: 3 });
    expect(requests[0]!.redeemedAt).toBe(INITIAL_NOW);
    expect(requests[0]!.checkedAt).toBe(INITIAL_NOW);
    expect(result).toMatchObject({ ordinal: 1, replayed: false });
    if (result.status === "redeemed") {
      expect(result.receipt.payload).toMatchObject({
        schema: "MJKTIX-REDEMPTION-RECEIPT",
        version: 1,
        authorityId: ticket.authorityId,
        ticketId: ticket.ticketId,
        verifierId: "e2e-gate-scanner",
        ordinal: 1,
        redeemedAt: INITIAL_NOW,
        usage: { mode: "limited", maxRedemptions: 3 },
      });
      expect(result.receipt.payload.ticketDigest.equals(buildCanonicalTicketPayloadDigest(ticket.toData()))).toBe(true);
      const receiptVerifier = new MajikTicketRedemptionReceiptVerifier({
        trustResolver: {
          resolveSigner: async (identity) => identity.signerId === RECEIPT_SIGNER_ID
            ? { identity, expected: expectedReceiptSigner() }
            : undefined,
        },
      });
      await expect(receiptVerifier.verify(result.receipt)).resolves.toMatchObject({
        status: "valid",
      });
    }
  });

  it("does not reach the redemption store for expired or mismatched verification results", async () => {
    const { ticket, clock } = await issueCompleteTicket();
    const consume = vi.fn(async (_request: RedemptionConsumeRequest, _createReceipt: RedemptionReceiptFactory) => {
      throw new Error("Store should not be reached for invalid verification.");
    });
    const store: RedemptionStore = { consume };
    const identifiers: IdentifierProvider = {
      createEventId: () => parseEventId("123e4567-e89b-42d3-a456-426614174004"),
      createTicketId: () => ticket.ticketId,
      createRedemptionId: () => parseRedemptionId("123e4567-e89b-42d3-a456-426614174005"),
    };
    const redeemer = new MajikTicketRedeemer({ store, clock, identifiers, receiptSigner: createReceiptSigner() });
    const verifierId = parseVerifierId("e2e-gate-scanner");
    const expired: FailedTicketVerificationResult = {
      status: "expired",
      eligible: false,
      ticketId: ticket.ticketId,
      verifiedAt: EXPIRES_AT,
      reasonCode: MAJIK_TICKET_ERROR.TICKET_EXPIRED,
      message: "Expired.",
    };
    await expect(redeemer.redeem(ticket, expired as never, verifierId)).rejects.toMatchObject({
      code: MAJIK_TICKET_ERROR.REDEMPTION_NOT_AUTHORIZED,
    });

    const mismatched: ValidTicketVerificationResult = {
      status: "valid",
      eligible: true,
      ticketId: parseTicketId("123e4567-e89b-42d3-a456-426614174099"),
      payloadDigest: buildCanonicalTicketPayloadDigest(ticket.toData()),
      verifiedAt: INITIAL_NOW,
      authorityTrusted: true,
      contextFreshness: "current",
      satisfiedPurposes: ["ticket-authority", "ticket-issuer"],
    };
    await expect(redeemer.redeem(ticket, mismatched, verifierId)).rejects.toMatchObject({
      code: MAJIK_TICKET_ERROR.REDEMPTION_NOT_AUTHORIZED,
    });
    expect(consume).not.toHaveBeenCalled();
  });

  it.each([
    ["duplicate", MAJIK_TICKET_ERROR.DUPLICATE_REDEMPTION],
    ["exhausted", MAJIK_TICKET_ERROR.REDEMPTION_EXHAUSTED],
  ] as const)("maps a store %s outcome without converting it into a success", async (status, reasonCode) => {
    const { ticket, clock } = await issueCompleteTicket();
    const store: RedemptionStore = {
      consume: async () => ({ status, remainingUses: 0 }),
    };
    const identifiers: IdentifierProvider = {
      createEventId: () => parseEventId("123e4567-e89b-42d3-a456-426614174006"),
      createTicketId: () => ticket.ticketId,
      createRedemptionId: () => parseRedemptionId("123e4567-e89b-42d3-a456-426614174007"),
    };
    const redeemer = new MajikTicketRedeemer({ store, clock, identifiers, receiptSigner: createReceiptSigner() });
    const verification: ValidTicketVerificationResult = {
      status: "valid",
      eligible: true,
      ticketId: ticket.ticketId,
      payloadDigest: buildCanonicalTicketPayloadDigest(ticket.toData()),
      verifiedAt: INITIAL_NOW,
      authorityTrusted: true,
      contextFreshness: "current",
      satisfiedPurposes: ["ticket-authority", "ticket-issuer"],
    };

    const result = await redeemer.redeem(
      ticket,
      verification,
      parseVerifierId("e2e-gate-scanner"),
    );
    expect(result).toMatchObject({ status, reasonCode, remainingUses: 0 });
  });

  it("converts redemption-store failures into a typed failure", async () => {
    const { ticket, clock } = await issueCompleteTicket();
    const store: RedemptionStore = {
      consume: async () => {
        throw new Error("simulated persistence failure");
      },
    };
    const identifiers: IdentifierProvider = {
      createEventId: () => parseEventId("123e4567-e89b-42d3-a456-426614174008"),
      createTicketId: () => ticket.ticketId,
      createRedemptionId: () => parseRedemptionId("123e4567-e89b-42d3-a456-426614174009"),
    };
    const redeemer = new MajikTicketRedeemer({ store, clock, identifiers, receiptSigner: createReceiptSigner() });
    const verification: ValidTicketVerificationResult = {
      status: "valid",
      eligible: true,
      ticketId: ticket.ticketId,
      payloadDigest: buildCanonicalTicketPayloadDigest(ticket.toData()),
      verifiedAt: INITIAL_NOW,
      authorityTrusted: true,
      contextFreshness: "current",
      satisfiedPurposes: ["ticket-authority", "ticket-issuer"],
    };

    await expect(redeemer.redeem(
      ticket,
      verification,
      parseVerifierId("e2e-gate-scanner"),
    )).rejects.toMatchObject({
      code: MAJIK_TICKET_ERROR.REDEMPTION_STORE_ERROR,
    });
  });

  it("rejects authority-key substitution, missing authority proof, signer-key reuse, and hybrid-policy downgrade", async () => {
    const harness = await issueCompleteTicket();
    const data = harness.ticket.toData();
    const proofs = data.proofs!;
    const authorityProof = proofs.signerProofs.find((proof) => proof.role === "authority")!;
    const issuerProof = proofs.signerProofs.find((proof) => proof.role === "issuer")!;

    // Authority and issuer key entries are required to be distinct. Reusing
    // the issuer key ID as the authority key ID is malformed policy, not
    // merely a missing-signature condition.
    expect(() => new FinalizedTicket({
      ...data,
      signingPolicy: {
        ...data.signingPolicy,
        authorityKeyId: ISSUER_KEY_ID,
      },
    } as never, harness.sdk.profiles)).toThrow(expect.objectContaining({
      code: MAJIK_TICKET_ERROR.INVALID_POLICY,
    }));

    expect(() => new FinalizedTicket({
      ...data,
      proofs: {
        ...proofs,
        signerProofs: proofs.signerProofs.filter((proof) => proof.role !== "authority"),
      },
    } as never, harness.sdk.profiles)).toThrow(expect.objectContaining({
      code: MAJIK_TICKET_ERROR.MISSING_REQUIRED_SIGNATURE,
    }));

    expect(() => new FinalizedTicket({
      ...data,
      proofs: {
        ...proofs,
        signerProofs: proofs.signerProofs.map((proof) => proof.role === "issuer"
          ? { ...proof, keyId: authorityProof.keyId, keyFingerprint: authorityProof.keyFingerprint }
          : proof),
      },
    } as never, harness.sdk.profiles)).toThrow(expect.objectContaining({
      code: MAJIK_TICKET_ERROR.SIGNER_POLICY_NOT_SATISFIED,
    }));

    expect(() => new FinalizedTicket({
      ...data,
      proofs: {
        ...proofs,
        signerProofs: proofs.signerProofs.map((proof) => proof.role === "issuer"
          ? { ...proof, algorithms: [KeyId.ED25519] }
          : proof),
      },
    } as never, harness.sdk.profiles)).toThrow(expect.objectContaining({
      code: MAJIK_TICKET_ERROR.ALGORITHM_POLICY_MISMATCH,
    }));

    expect(() => new FinalizedTicket({
      ...data,
      signingPolicy: {
        ...data.signingPolicy,
        requiredAlgorithms: [KeyId.ED25519],
      },
    } as never, harness.sdk.profiles)).toThrow(expect.objectContaining({
      code: MAJIK_TICKET_ERROR.ALGORITHM_POLICY_MISMATCH,
    }));

    expect(() => new FinalizedTicket({
      ...data,
      proofs: {
        ...proofs,
        finalizationAttestationSigner: {
          ...proofs.finalizationAttestationSigner,
          signerId: issuerProof.signerId,
          keyId: issuerProof.keyId,
          keyFingerprint: issuerProof.keyFingerprint,
        },
      },
    } as never, harness.sdk.profiles)).toThrow(expect.objectContaining({
      code: MAJIK_TICKET_ERROR.INVALID_FINALIZATION_ATTESTATION,
    }));

    // Removing the actual authority signature record must not be accepted
    // merely because its separate proof reference remains in the document.
    const envelope = proofs.signatureEnvelope.value as MajikSignatureEnvelopeV2;
    const envelopeJson = envelope.toJSON();
    const envelopeWithoutAuthority = MajikSignatureEnvelopeV2.fromJSON({
      ...envelopeJson,
      signatures: envelopeJson.signatures.filter(
        (record) => record.signerId !== authorityProof.keyFingerprint,
      ),
    });
    const missingAuthorityRecord = new FinalizedTicket({
      ...data,
      proofs: {
        ...proofs,
        signatureEnvelope: {
          ...proofs.signatureEnvelope,
          value: envelopeWithoutAuthority,
        },
      },
    } as never, harness.sdk.profiles);
    const missingAuthorityResult = await createOfflineVerifier(harness).verify(missingAuthorityRecord);
    expect(missingAuthorityResult).toMatchObject({
      status: "invalid",
      eligible: false,
    });
  });

  it("rejects a finalization attestation signed for a different ticket envelope", async () => {
    const original = await issueCompleteTicket();
    const other = await issueCompleteTicket();
    const originalData = original.ticket.toData();
    const originalProofs = originalData.proofs!;
    const otherProofs = other.ticket.proofs!;

    const substituted = new FinalizedTicket({
      ...originalData,
      proofs: {
        ...originalProofs,
        finalizationAttestation: otherProofs.finalizationAttestation,
      },
    } as never, original.sdk.profiles);

    const result = await createOfflineVerifier(original).verify(substituted);
    expect(result).toMatchObject({
      status: "invalid",
      eligible: false,
      reasonCode: MAJIK_TICKET_ERROR.INVALID_FINALIZATION_ATTESTATION,
    });
  });

  it("binds an immutable replacement ticket to the exact predecessor digest and rejects predecessor substitution", async () => {
    const previous = await issueCompleteTicket();
    const previousSnapshot = previous.ticket.toData();
    const previousDigest = buildCanonicalTicketPayloadDigest(previousSnapshot);
    const replacement = await issueCompleteTicket({
      supersedes: {
        ticketId: previous.ticket.ticketId,
        documentDigest: previousDigest,
        reason: "Reissued after a ticket amendment.",
      },
    });

    expect(replacement.ticket.ticketId).not.toBe(previous.ticket.ticketId);
    expect(replacement.ticket.supersedes?.ticketId).toBe(previous.ticket.ticketId);
    expect(replacement.ticket.supersedes?.documentDigest.equals(previousDigest)).toBe(true);
    expect(await createOfflineVerifier(replacement).verify(replacement.ticket)).toMatchObject({
      status: "valid",
      eligible: true,
    });

    // Issuing a replacement never mutates or invalidates the predecessor snapshot.
    expect(previous.ticket.toData()).toEqual(previousSnapshot);
    expect(buildCanonicalTicketPayloadDigest(previous.ticket.toData()).equals(previousDigest)).toBe(true);
    expect(await createOfflineVerifier(previous).verify(previous.ticket)).toMatchObject({
      status: "valid",
      eligible: true,
    });

    const substitutedPredecessor = new FinalizedTicket({
      ...replacement.ticket.toData(),
      supersedes: {
        ...replacement.ticket.supersedes!,
        ticketId: parseTicketId("123e4567-e89b-42d3-a456-426614174777"),
      },
    } as never, replacement.sdk.profiles);

    expect(await createOfflineVerifier(replacement).verify(substitutedPredecessor)).toMatchObject({
      status: "invalid",
      eligible: false,
      reasonCode: MAJIK_TICKET_ERROR.INVALID_SIGNATURE,
    });

    const substitutedDigest = new FinalizedTicket({
      ...replacement.ticket.toData(),
      supersedes: {
        ...replacement.ticket.supersedes!,
        documentDigest: buildCanonicalTicketPayloadDigest(replacement.ticket.toData()),
      },
    } as never, replacement.sdk.profiles);
    expect(await createOfflineVerifier(replacement).verify(substitutedDigest)).toMatchObject({
      status: "invalid",
      eligible: false,
      reasonCode: MAJIK_TICKET_ERROR.INVALID_SIGNATURE,
    });
  });
});
