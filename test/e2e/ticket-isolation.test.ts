import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { KeyId, MajikKey } from "@majikah/majik-key";
import type { TicketHolderPolicy } from "../../src/core/domain/policy.js";
import type { TicketSignerIdentity } from "../../src/core/domain/types.js";
import type { EventTicketProfileData } from "../../src/core/domain/profiles.js";
import type { TicketAuthorizationResult } from "../../src/core/domain/results.js";
import { FinalizedTicket } from "../../src/core/domain/ticket-document.js";
import { MAJIK_TICKET_ERROR } from "../../src/core/errors/errors.js";
import { MajikKeySigningProvider } from "../../src/adapters/majik-key-signing-provider.js";
import type { MajikKeySignerBinding } from "../../src/adapters/majik-key-signing-provider.js";
import {
  parseAuthorityId,
  parseAuthorityKeyId,
  parseEventId,
  parseIssuerId,
  parseSignerId,
} from "../../src/core/identity/ids.js";
import type { EventId } from "../../src/core/identity/ids.js";
import type { AuthoritySignerRosterSnapshot } from "../../src/core/ports/authority-manifest.js";
import { createAuthoritySignerRosterDigest } from "../../src/core/ports/authority-manifest.js";
import type { ClockProvider } from "../../src/core/ports/clock.js";
import type { TicketEligibilityEvaluator } from "../../src/core/ports/eligibility.js";
import type { TrustResolver } from "../../src/core/ports/trust.js";
import { MajikTicket } from "../../src/core/majik-ticket.js";
import { MajikTicketFactory } from "../../src/core/services/factory.js";
import { MajikTicketIssuanceCoordinator } from "../../src/core/services/issuance-coordinator.js";
import { MajikTicketIssuer } from "../../src/core/services/issuer.js";
import { MajikTicketVerificationService } from "../../src/core/services/verifier.js";

const PASSPHRASE = "MajikTicket-Isolation-E2E-Only!";
const ISSUE_TIME = "2026-12-23T00:00:00.000Z";
const DEFAULT_EXPIRY = "2027-01-01T00:00:00.000Z";
const LATER_EXPIRY = "2027-02-01T00:00:00.000Z";
const REQUIRED_ALGORITHMS = [KeyId.ED25519, KeyId.ML_DSA_87] as const;

const EVENT_A = parseEventId("123e4567-e89b-42d3-a456-426614174101");
const EVENT_B = parseEventId("123e4567-e89b-42d3-a456-426614174102");

const generatedKeys: MajikKey[] = [];

interface OrganizerIssueOptions {
  readonly expiresAt?: string;
  readonly holderBound?: boolean;
}

interface OrganizerFixture {
  readonly authorityId: ReturnType<typeof parseAuthorityId>;
  readonly holderKey: MajikKey;
  readonly issue: (eventId: EventId, options?: OrganizerIssueOptions) => Promise<FinalizedTicket<"event-entry">>;
  readonly createVerifier: (enforceEventId?: boolean) => MajikTicketVerificationService;
  readonly setNow: (value: string) => void;
}

const eventEntryEligibilityEvaluator: TicketEligibilityEvaluator = {
  evaluate: async (ticket, context): Promise<TicketAuthorizationResult> => {
    const expectedEventId = (
      context.callerContext as { readonly expectedEventId?: string } | undefined
    )?.expectedEventId;
    if (expectedEventId === undefined) {
      return {
        status: "indeterminate",
        ticketId: ticket.ticketId,
        reasonCode: MAJIK_TICKET_ERROR.PROFILE_CONTEXT_UNAVAILABLE,
        reasons: ["The scanner did not supply its independently configured event ID."],
      };
    }

    const actualEventId = (ticket.profileData as EventTicketProfileData).eventId;
    if (actualEventId !== expectedEventId) {
      return {
        status: "denied",
        ticketId: ticket.ticketId,
        reasonCode: MAJIK_TICKET_ERROR.TICKET_NOT_ELIGIBLE,
        reasons: ["The signed eventId does not match this scanner's configured event."],
      };
    }

    return {
      status: "authorized",
      ticketId: ticket.ticketId,
      reasons: ["The signed eventId matches this scanner's configured event."],
    };
  },
};

async function createOrganizerFixture(prefix: string): Promise<OrganizerFixture> {
  let currentTime = ISSUE_TIME;
  const clock: ClockProvider = {
    now: () => new Date(currentTime),
  };
  const setNow = (value: string) => {
    currentTime = value;
  };

  const mnemonics = await Promise.all([
    MajikKey.generateMnemonic(128, "en"),
    MajikKey.generateMnemonic(128, "en"),
    MajikKey.generateMnemonic(128, "en"),
  ]);
  const [authorityKey, issuerKey, holderKey] = await Promise.all([
    MajikKey.create(mnemonics[0]!, PASSPHRASE, prefix + " authority"),
    MajikKey.create(mnemonics[1]!, PASSPHRASE, prefix + " issuer"),
    MajikKey.create(mnemonics[2]!, PASSPHRASE, prefix + " holder"),
  ]);
  generatedKeys.push(authorityKey, issuerKey, holderKey);

  const authorityId = parseAuthorityId(prefix + "-authority");
  const issuerId = parseIssuerId(prefix + "-issuer");
  const authoritySignerId = parseSignerId(prefix + "-authority-signer");
  const issuerSignerId = parseSignerId(prefix + "-issuer-signer");
  const holderSignerId = parseSignerId(prefix + "-holder-signer");
  const authorityKeyId = parseAuthorityKeyId(prefix + "-authority-key");
  const issuerKeyId = parseAuthorityKeyId(prefix + "-issuer-key");
  const holderKeyId = parseAuthorityKeyId(prefix + "-holder-key");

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
      {
        signerId: holderSignerId,
        keyId: holderKeyId,
        role: "holder",
        key: holderKey,
        algorithms: REQUIRED_ALGORITHMS,
        holderRef: prefix + "-holder",
      },
    ] satisfies MajikKeySignerBinding[],
    authorities: [{ authorityId, signerId: authoritySignerId }],
  });

  const authoritySigner = await provider.resolveSigner(authoritySignerId);
  const issuerSigner = await provider.resolveSigner(issuerSignerId);
  if (!authoritySigner || !issuerSigner) {
    throw new Error("The organizer fixture could not resolve its own signers.");
  }
  const signerIdentities: TicketSignerIdentity[] = [authoritySigner, issuerSigner];

  const rosterBase = {
    authorityId,
    version: prefix + "-roster-v1",
    issuedAt: "2026-12-22T00:00:00.000Z",
    expiresAt: "2028-01-01T00:00:00.000Z",
    signers: signerIdentities,
    groups: [],
  };
  const roster: AuthoritySignerRosterSnapshot = {
    ...rosterBase,
    digest: createAuthoritySignerRosterDigest(rosterBase),
  };

  const trustResolver: TrustResolver = {
    resolveAuthority: async (requestedAuthorityId) => {
      if (requestedAuthorityId !== authorityId) {
        return { status: "missing", reason: "This scanner has not provisioned that event owner's authority." };
      }
      const authority = await provider.resolveAuthority(authorityId);
      return authority
        ? { status: "trusted", authority }
        : { status: "missing", reason: "The event owner's authority key is unavailable." };
    },
    resolveSigner: async (requestedAuthorityId, signerId) => {
      if (requestedAuthorityId !== authorityId) {
        return { status: "missing", reason: "This scanner has not provisioned that event owner's signer roster." };
      }
      const signer = await provider.resolveSigner(signerId);
      return signer
        ? { status: "trusted", signer }
        : { status: "missing", reason: "The signer is not provisioned for this event owner." };
    },
  };

  const rosterResolver = {
    resolveRoster: async (requestedAuthorityId: typeof authorityId) => {
      return requestedAuthorityId === authorityId
        ? { status: "authenticated" as const, roster }
        : { status: "missing" as const, reason: "No authenticated roster is provisioned for this authority." };
    },
  };

  const coordinator = new MajikTicketIssuanceCoordinator({
    signerProvider: provider,
    authorityProvider: provider,
    trustResolver,
    rosterResolver,
    holderSignerResolver: provider,
    clock,
  });
  const sdk = new MajikTicket({
    factory: new MajikTicketFactory({ clock }),
    issuer: new MajikTicketIssuer(coordinator),
  });

  const issue = async (
    eventId: EventId,
    options: OrganizerIssueOptions = {},
  ): Promise<FinalizedTicket<"event-entry">> => {
    const holderPolicy: TicketHolderPolicy | undefined = options.holderBound
      ? {
          mode: "bound",
          holderRef: prefix + "-holder",
          publicKeyFingerprint: holderKey.fingerprint,
          acceptance: "required",
        }
      : undefined;
    const draft = sdk.createDraft({
      authorityId,
      issuerId,
      profile: { id: "event-entry", version: 1 },
      profileData: {
        eventId,
        scheduleRevisionAtIssue: 1,
        admissionClass: "general",
      },
      validity: { expiresAt: options.expiresAt ?? DEFAULT_EXPIRY },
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
      ...(holderPolicy !== undefined ? { holderPolicy } : {}),
    });

    let pending = await sdk.issuer.issue(draft);
    if (holderPolicy !== undefined) {
      pending = await sdk.issuer.collectSignature(pending, holderSignerId);
    }
    return await sdk.issuer.finalize(pending) as FinalizedTicket<"event-entry">;
  };

  const createVerifier = (enforceEventId = false): MajikTicketVerificationService => {
    return new MajikTicketVerificationService({
      trustResolver,
      rosterResolver,
      holderSignerResolver: provider,
      clock,
      statusResolver: {
        resolveStatus: async (requestedAuthorityId, ticketId, now) => ({
          status: "active",
          authorityId: requestedAuthorityId,
          ticketId,
          statusVersion: prefix + "-status-v1",
          checkedAt: now,
          validUntil: "2028-01-01T00:00:00.000Z",
        }),
      },
      ...(enforceEventId ? { eligibilityEvaluator: eventEntryEligibilityEvaluator } : {}),
    });
  };

  return { authorityId, holderKey, issue, createVerifier, setNow };
}

afterAll(() => {
  for (const key of generatedKeys) key.lock();
});

describe("MajikTicket event and holder isolation E2E", () => {
  let organizerA: OrganizerFixture;
  let organizerB: OrganizerFixture;

  beforeAll(async () => {
    [organizerA, organizerB] = await Promise.all([
      createOrganizerFixture("organizer-a"),
      createOrganizerFixture("organizer-b"),
    ]);
  });

  it("accepts an event ticket only when its signed eventId matches the scanner's configured event", async () => {
    const ticket = await organizerA.issue(EVENT_A);
    const verifier = organizerA.createVerifier(true);

    const atIntendedEvent = await verifier.verify(ticket, {
      profileContext: { expectedEventId: EVENT_A },
    });
    expect(atIntendedEvent.status).toBe("valid");

    const withoutScannerEvent = await verifier.verify(ticket);
    expect(withoutScannerEvent).toMatchObject({
      status: "indeterminate",
      eligible: false,
      reasonCode: MAJIK_TICKET_ERROR.PROFILE_CONTEXT_UNAVAILABLE,
    });

    const atDifferentEvent = await verifier.verify(ticket, {
      profileContext: { expectedEventId: EVENT_B },
    });
    expect(atDifferentEvent).toMatchObject({
      status: "ineligible",
      eligible: false,
      reasonCode: MAJIK_TICKET_ERROR.TICKET_NOT_ELIGIBLE,
    });
  });

  it("accepts each organizer's own ticket but rejects another organizer's ticket in an unprovisioned trust domain", async () => {
    const ticketA = await organizerA.issue(EVENT_A);
    const ticketB = await organizerB.issue(EVENT_B);

    const acceptedA = await organizerA.createVerifier(true).verify(ticketA, {
      profileContext: { expectedEventId: EVENT_A },
    });
    const acceptedB = await organizerB.createVerifier(true).verify(ticketB, {
      profileContext: { expectedEventId: EVENT_B },
    });
    expect(acceptedA.status).toBe("valid");
    expect(acceptedB.status).toBe("valid");

    const foreignTicketAtA = await organizerA.createVerifier(true).verify(ticketB, {
      profileContext: { expectedEventId: EVENT_A },
    });
    expect(foreignTicketAtA).toMatchObject({
      status: "untrusted",
      eligible: false,
      reasonCode: MAJIK_TICKET_ERROR.UNTRUSTED_AUTHORITY,
    });
  });

  it("rejects a valid payload injected from another organizer's ticket while retaining the first ticket's proof bundle", async () => {
    const ticketA = await organizerA.issue(EVENT_A);
    const ticketB = await organizerB.issue(EVENT_B);

    const injected = new FinalizedTicket({
      ...ticketA.toData(),
      ticketId: ticketB.ticketId,
      profileData: ticketB.profileData,
    } as never);

    const result = await organizerA.createVerifier(true).verify(injected, {
      profileContext: { expectedEventId: EVENT_A },
    });
    expect(result).toMatchObject({
      status: "invalid",
      eligible: false,
      reasonCode: MAJIK_TICKET_ERROR.INVALID_SIGNATURE,
    });

    expect(() => new FinalizedTicket({
      ...ticketA.toData(),
      proofs: ticketB.proofs,
    } as never)).toThrow();
  });

  it("expires at the signed boundary and rejects an attempt to extend expiresAt without new authority proofs", async () => {
    const signedExpiry = "2026-12-24T00:00:00.000Z";
    const ticket = await organizerA.issue(EVENT_A, { expiresAt: signedExpiry });
    const verifier = organizerA.createVerifier(true);

    organizerA.setNow(signedExpiry);
    const expired = await verifier.verify(ticket, {
      profileContext: { expectedEventId: EVENT_A },
    });
    expect(expired).toMatchObject({
      status: "expired",
      eligible: false,
      reasonCode: MAJIK_TICKET_ERROR.TICKET_EXPIRED,
    });

    const extended = new FinalizedTicket({
      ...ticket.toData(),
      validity: { ...ticket.validity, expiresAt: LATER_EXPIRY },
    } as never);
    const attemptedRevival = await verifier.verify(extended, {
      profileContext: { expectedEventId: EVENT_A },
    });
    expect(attemptedRevival).toMatchObject({
      status: "invalid",
      eligible: false,
    });
  });

  it("rejects a stolen holder-bound ticket when another authenticated holder or device key presents it", async () => {
    const ticket = await organizerA.issue(EVENT_A, { holderBound: true });
    const verifier = organizerA.createVerifier(true);

    const rightfulHolder = await verifier.verify(ticket, {
      profileContext: { expectedEventId: EVENT_A },
      holderPublicKeyFingerprint: organizerA.holderKey.fingerprint,
    });
    expect(rightfulHolder.status).toBe("valid");

    const otherPresenter = await verifier.verify(ticket, {
      profileContext: { expectedEventId: EVENT_A },
      holderPublicKeyFingerprint: organizerB.holderKey.fingerprint,
    });
    expect(otherPresenter).toMatchObject({
      status: "ineligible",
      eligible: false,
      reasonCode: MAJIK_TICKET_ERROR.TICKET_NOT_ELIGIBLE,
    });
  });

  it("makes the bearer-copy limitation explicit across independent offline verifiers", async () => {
    const bearerTicket = await organizerA.issue(EVENT_A);
    const scannerA = organizerA.createVerifier(true);
    const scannerB = organizerA.createVerifier(true);

    const [firstDevice, copiedTicketOnSecondDevice] = await Promise.all([
      scannerA.verify(bearerTicket, { profileContext: { expectedEventId: EVENT_A } }),
      scannerB.verify(bearerTicket, { profileContext: { expectedEventId: EVENT_A } }),
    ]);

    // A bearer document has no presenter-key proof. Cryptographic verification
    // cannot detect that its bytes were copied to another disconnected device.
    // Duplicate-use enforcement is a separate redemption-store concern.
    expect(firstDevice.status).toBe("valid");
    expect(copiedTicketOnSecondDevice.status).toBe("valid");
  });
});
