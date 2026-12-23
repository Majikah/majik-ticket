# Installation and Integration Guide

This guide walks an event organizer and an application developer through installing MajikTicket, connecting signing keys and authority trust, issuing tickets, and preparing an end-user admission flow.

The examples use TypeScript and the Majik Key adapter included in MajikTicket. Replace the example IDs, dates, event details, and secure-storage functions with values from your own event system.

## 1. Understand the parts

MajikTicket is the ticket format and SDK. It does not replace your event-management or admission application.

| Part | Who provides it | What it does |
| --- | --- | --- |
| MajikTicket | This SDK | Creates ticket claims, coordinates signatures, parses documents, verifies proof bundles, and redeems ticket uses. |
| Majik Key | Organizer and staff | Creates and protects the keys used to sign tickets and redemption receipts. |
| Authority trust data | Event authority or its administration system | Identifies the authority key, approved issuers, staff roster, revocations, and signed event-context updates. |
| Organizer application | Event owner / ticket issuer | Manages events, payments, attendee records, ticket inventory, invitations, and delivery. |
| Scanner application | Gate staff / online event application | Loads trusted scanner configuration, verifies tickets, applies admission rules, and records admission. |
| Redemption store | Organizer / admission operator | Records each accepted use so the same single-use ticket cannot be accepted again within the store's coordination scope. |

A working deployment needs both key custody and trust data. Creating a key does not automatically make it an authorized event signer. The authority must approve the signer and publish the corresponding authenticated roster.

## 2. Install the packages

Use Node.js **22.12.0 or newer** for the Node.js adapters and CLI.

After the MajikTicket release is available in the npm registry:

~~~sh
npm install @majikah/majik-ticket @majikah/majik-key
~~~

For the command-line tools:

~~~sh
npm install --global @majikah/majik-ticket
mjktix --help
~~~

The Majik Key CLI can be run separately:

~~~sh
npx @majikah/majik-key generate
~~~

The package files in this repository define the intended package names and executable names. Before a production install, check that the specific MajikTicket and Majik Key versions you intend to use have actually been published to the registry.

If you are working from a local checkout, install dependencies and build the package from its repository:

~~~sh
npm ci
npm run typecheck
npm test
npm run build
~~~

## 3. Create and protect organizer keys

Each signer needs a distinct Majik Key account. At a minimum, an issuance service normally has:

- One authority signer account. This key belongs to the event authority, not just to an individual ticket seller.
- One issuer signer account for the ticketing organization or issuing service.
- One key account for every staff member who may co-sign tickets.
- A holder key account only when the application uses cryptographically bound ticket holders.

Authority, issuer, and staff identities must match the authenticated authority roster. Do not reuse one Majik Key fingerprint for multiple signer IDs or signer roles.

### Generate a key from TypeScript

This example demonstrates local key creation. It is not a production secrets-storage implementation.

~~~ts
import { MajikKey } from "@majikah/majik-key";

const recoveryPhrase = await MajikKey.generateMnemonic();

// Obtain this from a password manager, OS vault, or another secure secret
// source. Do not hard-code it in a source file or commit it to Git.
const passphrase = await secretStore.read("organizer-key-passphrase");

const organizerKey = await MajikKey.create(
  recoveryPhrase,
  passphrase,
  "Event Organizer",
);

// The normal JSON form contains encrypted key material, not raw private keys.
// Store it in protected application storage.
const encryptedAccount = organizerKey.toString();
await secureAccountStore.write("organizer-primary", encryptedAccount);

// Record the recovery phrase offline in the organization's recovery process.
// Do not persist it next to the encrypted account file.
console.log("Organizer fingerprint:", organizerKey.fingerprint);
~~~

The four core keys are created by default, including Ed25519 and ML-DSA-87 signing keys. The example below uses those two signature algorithms together. Keep recovery phrases offline and limit who can unlock authority and issuer keys.

MajikTicket's signing adapter works with unlocked Majik Key handles. Your service should unlock keys only for the signing operation, restrict access to the provider, and lock the accounts when the operation is complete. Avoid printing secret material or serializing dangerous exports.

## 4. Set up the authority and signer trust

Before issuing tickets, obtain these items from the authority's authenticated setup process:

1. An authority trust anchor containing the root public signer and authority identity.
2. A signed authority trust bundle containing the current manifest, signer roster, status data, and any profile-context updates.
3. An independently retained checkpoint for the latest accepted manifest revision and digest.
4. The exact signer IDs, authority key IDs, roles, public-key fingerprints, and algorithm capabilities approved by that authority.
5. The event authority ID and the issuer principal ID delegated to your ticket-issuing service.

MajikTicket does not invent these trust records from a ticket or create an authority root automatically. The root anchor must be provisioned out of band. For a real deployment, store the checkpoint separately from the replaceable trust bundle.

### Configure the local trust service

~~~ts
import {
  AuthorityTrustService,
  MajikSignatureAuthorityRecordVerifier,
} from "@majikah/majik-ticket";

// Load these values from the authority's signed provisioning process.
// They are not values to copy from a ticket supplied by an attendee.
const rootAnchor = await trustStore.readRootAnchor();
const signedTrustBundle = await trustStore.readBundle();
const savedCheckpoint = await trustStore.readCheckpoint();

const authorityTrust = new AuthorityTrustService({
  anchor: rootAnchor,
  bundle: signedTrustBundle,
  signatureVerifier: new MajikSignatureAuthorityRecordVerifier(),
  checkpoint: savedCheckpoint,
});

const trustCheck = await authorityTrust.verifyBundle();

if (trustCheck.status !== "authenticated") {
  throw new Error(
    "Authority trust is not current: " +
      (trustCheck.status === "authenticated" ? "" : trustCheck.reason),
  );
}

// Save this independently after your operator has accepted the new revision.
// Never store the checkpoint only inside the bundle it is meant to protect.
await trustStore.writeCheckpoint(await authorityTrust.getCheckpoint());
~~~

This code checks the bundle supplied by your trust store. It does not create or approve the authority, issue a manifest, or grant the organizer a delegation.

### Connect the signer keys

The following identifiers are examples. In production, load the IDs from the authenticated authority roster and verify that they match the key handles you load from secure storage.

~~~ts
import { KeyId, MajikKey } from "@majikah/majik-key";
import {
  MajikKeySigningProvider,
  MajikTicket,
  MajikTicketIssuanceCoordinator,
  MajikTicketIssuer,
  parseAuthorityId,
  parseAuthorityKeyId,
  parseIssuerId,
  parseSignerId,
} from "@majikah/majik-ticket";

const authorityId = parseAuthorityId("event-authority");
const issuerId = parseIssuerId("organizer-issuer");

const authoritySignerId = parseSignerId("authority-root-signer");
const issuerSignerId = parseSignerId("organizer-issuer-signer");

const authorityKeyId = parseAuthorityKeyId("authority-key-2026");
const issuerKeyId = parseAuthorityKeyId("issuer-key-2026");

// These loader functions belong to your application. Load separate Majik Key
// accounts and unlock them through your secure key-management mechanism.
const authorityKey: MajikKey = await keyStore.loadUnlocked("authority");
const issuerKey: MajikKey = await keyStore.loadUnlocked("issuer");

const requiredAlgorithms = [KeyId.ED25519, KeyId.ML_DSA_87] as const;

const signerProvider = new MajikKeySigningProvider({
  signers: [
    {
      signerId: authoritySignerId,
      keyId: authorityKeyId,
      role: "authority",
      principalId: authorityId,
      key: authorityKey,
      algorithms: requiredAlgorithms,
    },
    {
      signerId: issuerSignerId,
      keyId: issuerKeyId,
      role: "issuer",
      principalId: issuerId,
      key: issuerKey,
      algorithms: requiredAlgorithms,
    },
  ],
  authorities: [
    {
      authorityId,
      signerId: authoritySignerId,
    },
  ],
});

const issuanceCoordinator = new MajikTicketIssuanceCoordinator({
  signerProvider,
  authorityProvider: signerProvider,
  trustResolver: authorityTrust,
  rosterResolver: authorityTrust,
});

const sdk = new MajikTicket({
  issuer: new MajikTicketIssuer(issuanceCoordinator),
});
~~~

The configured signer IDs, roles, key IDs, fingerprints, and algorithms must agree with the authenticated authority roster. The authority and issuer need separate signers and keys. When the event requires staff signatures, add those staff accounts to the provider and ensure they are included in the authority's signed roster and group definitions.

### Create the signing policy

The signing policy selects the authority and issuer identities and pins the exact authenticated roster revision:

~~~ts
const signingPolicy = {
  authoritySignerId,
  issuerSignerId,
  authorityKeyId,
  issuerKeyId,
  requiredAlgorithms: [KeyId.ED25519, KeyId.ML_DSA_87],
  roster: {
    version: trustCheck.roster.version,
    digest: trustCheck.roster.digest,
  },
  staff: { mode: "none" as const },
};
~~~

Do not calculate a roster digest from a subset of the signers or invent a version. Use the authenticated roster and its digest supplied by the authority trust service.

## 5. Understand the ticket settings

The full TicketDraftInput is used by createDraft. The convenience issue methods supply the built-in profile descriptor and, for event attendance shortcuts, the attendance mode.

| Input | Required? | What it controls | Example / available choices |
| --- | --- | --- | --- |
| authorityId | Yes | Organization responsible for authority records and signer approvals. | The authority ID from the authenticated trust bundle. |
| issuerId | Yes | Issuer principal that the authority has delegated to issue tickets. | The issuer ID in the authority's current delegation. |
| profile | Yes for createDraft | Selects the versioned ticket type. | event-entry, queue, boarding, reservation, claim, access-pass. The helper methods choose it for you. |
| profileData | Yes | Signed ticket entitlements. | For events, event ID, schedule revision, attendance mode, access dates/sessions, party size, seat assignments, and inclusions. |
| validity | Yes | Absolute time when the ticket expires, with an optional not-before time. | { notBefore?, expiresAt }. Expiry must be after the final permitted admission time. |
| usage | Yes | Total number of times the ticket may be redeemed. | single, limited with maxRedemptions, unlimited. |
| signingPolicy | Yes | Which authority, issuer, staff signers, roster revision, and algorithms must approve the ticket. | See the signing options below. |
| holderPolicy | No | Whether the ticket is a bearer ticket or tied to a holder key. | Defaults to bearer with no holder acceptance. |
| extensions | No | Adds namespaced, signed application-specific values. | Use only stable, versioned extension names. |
| metadata | No | Provides event title, date, venue, image, and other display information. | EventMetadata. It is not a signed admission entitlement. |
| transferPolicy | No | Controls ticket transfer behavior. | non-transferable or transferable with holder-acceptance and transfer-limit settings. |
| authorityContext | No | Pins a separately signed authority context revision. | Use when admission depends on an authenticated event state. |
| supersedes | No | Links this ticket to the exact previous ticket being replaced. | Include the previous ticket ID and document digest. |

### Event profile settings

| Field | What it means | Available choices / rules |
| --- | --- | --- |
| eventId | Stable ID for the event occurrence. | Canonical lowercase UUIDv4. Generate once and keep it in your event database. |
| scheduleRevisionAtIssue | Revision of the event schedule when the ticket is issued. | Positive integer. |
| attendanceMode | How the ticket holder attends. | in-person, online, hybrid. The helper method sets this field. |
| access | Which event dates or sessions are allowed. | Date list with IANA time zone, or list of stable session IDs. |
| partySize | Total number of people this ticket admits. | Positive integer; includes the primary attendee. |
| seatAssignments | Signed seats assigned to the group. | Optional; when present, the list must contain exactly partySize unique seat references. |
| gateId | Optional gate restriction. | A gate ID recognized by your scanner application. |
| admissionClass / section | Optional ticket class or area. | For example, VIP, general, balcony, or a defined section code. |
| inclusions | Signed entitlement to collect catalogue items. | Optional item references, quantities, grant source, and once/per-date/per-session redemption. |

### Staff signing options

Authority and issuer signatures are always required. The staff option adds extra approvals:

| Staff mode | Required values | Effect |
| --- | --- | --- |
| none | mode: "none" | No additional staff signatures. |
| explicit | requiredSignerIds | Every named staff member must sign. Use when the event requires particular people to approve each ticket. |
| all-of | groupId, rosterVersion | Every staff signer in the named authority-approved group must sign. |
| threshold | groupId, rosterVersion, requiredCount | At least the required number of signers in the approved group must sign. |

Staff members must already be approved in the authenticated roster. Adding a name to the ticket's signing policy does not grant that person authority.

### Holder options

| Holder mode | Effect | Application requirement |
| --- | --- | --- |
| bearer | Ticket is checked by possession. | The application must accept that the ticket can be copied or forwarded. |
| bound | Ticket is linked to a public-key fingerprint and holder reference. | The presenter must authenticate with the matching key; the verifier receives the authenticated fingerprint. |
| acceptance required | Holder acceptance is an additional required signature. | The issuance provider must be able to resolve and sign with the bound holder identity before finalization. |

A bound key identifies a holder key, not a physical phone. Do not describe it as device binding.

## 6. Issue a seat-based event ticket

Use one stable event ID for the event record and all tickets for that event. The scanner should load that same expected event ID from trusted event configuration.

~~~ts
import { randomUUID } from "node:crypto";
import { parseEventId } from "@majikah/majik-ticket";

const eventId = parseEventId(randomUUID());
await eventStore.save({
  eventId,
  scheduleRevision: 1,
  title: "Majikah Live",
});

const pending = await sdk.issueInPersonEvent({
  authorityId,
  issuerId,
  validity: {
    expiresAt: "2027-04-02T15:59:59.999Z",
  },
  usage: { mode: "single" },
  signingPolicy,
  profileData: {
    eventId,
    scheduleRevisionAtIssue: 1,
    access: {
      mode: "dates",
      timeZone: "Asia/Manila",
      dates: ["2027-04-02"],
    },
    partySize: 1,
    seatAssignments: ["B-12"],
    gateId: "north-gate",
    admissionClass: "reserved",
    section: "balcony",
  },
  metadata: {
    name: "Majikah Live",
    startsAt: "2027-04-02T11:00:00.000Z",
    endsAt: "2027-04-02T14:00:00.000Z",
    timeZone: "Asia/Manila",
    venue: "Main Hall",
    displayReference: "Seat B-12",
  },
});

// With staff: none and bearer holder policy, no additional proofs are pending.
const ticket = await sdk.issuer.finalize(pending);
const bytes = await sdk.serialize(ticket);
await ticketStorage.write("admission-001.mjktix", bytes);
~~~

The seat assignment is in profileData and is part of the signed ticket. The display reference in metadata is only a label for the ticket interface. Your ticket inventory service must still ensure that the same seat is not sold twice.

## 7. Issue an online event ticket

An online ticket still uses the event-entry profile. Its attendance mode is set to online by the helper method.

~~~ts
const pending = await sdk.issueOnlineEvent({
  authorityId,
  issuerId,
  validity: {
    expiresAt: "2027-05-18T15:59:59.999Z",
  },
  usage: { mode: "single" },
  signingPolicy,
  profileData: {
    eventId: onlineEventId,
    scheduleRevisionAtIssue: 1,
    access: {
      mode: "sessions",
      sessionIds: ["online-main-session"],
    },
    partySize: 1,
  },
  metadata: {
    name: "Majikah Online Summit",
    startsAt: "2027-05-18T01:00:00.000Z",
    endsAt: "2027-05-18T09:00:00.000Z",
    timeZone: "Asia/Manila",
    venue: "online",
  },
});

const ticket = await sdk.issuer.finalize(pending);
const ticketBytes = await sdk.serialize(ticket);
await ticketStorage.write("online-admission.mjktix", ticketBytes);
~~~

Keep private webinar or meeting links in your authenticated event application. Do not put a secret meeting URL into public ticket metadata and assume the ticket protects it. After a valid ticket check, your app can separately authenticate the attendee and provide the correct session link.

## 8. Issue a multi-day event pass

For multi-day access, use a date allowlist and an explicit total redemption allowance. The event eligibility evaluator must check that the ticket is being used on one of the signed dates. The usage policy limits the total number of redemptions; it does not itself choose which date is valid.

~~~ts
const passDates = ["2027-06-10", "2027-06-11", "2027-06-12"];

const pending = await sdk.issueInPersonEvent({
  authorityId,
  issuerId,
  validity: {
    expiresAt: "2027-06-12T15:59:59.999Z",
  },
  usage: {
    mode: "limited",
    maxRedemptions: 3,
  },
  signingPolicy,
  profileData: {
    eventId: festivalEventId,
    scheduleRevisionAtIssue: 2,
    access: {
      mode: "dates",
      timeZone: "Asia/Manila",
      dates: passDates,
    },
    partySize: 1,
    admissionClass: "three-day-pass",
  },
  metadata: {
    name: "Three-Day Festival Pass",
    startsAt: "2027-06-10T00:00:00.000Z",
    endsAt: "2027-06-12T15:00:00.000Z",
    timeZone: "Asia/Manila",
    venue: "Festival Grounds",
  },
});

const pass = await sdk.issuer.finalize(pending);
await ticketStorage.write("three-day-pass.mjktix", await sdk.serialize(pass));
~~~

Use your event schedule to calculate the exact UTC expiry and keep the named time zone consistent. The V1 store enforces the ticket-wide `maxRedemptions` allowance; it does not track a separate use count for each date. If the application needs exactly one admission per date, its own atomic transaction model must enforce per-date uniqueness in addition to checking the signed date allowlist.

## 9. Issue a ticket that requires multiple staff members

First, the authority must include each staff member in the signed roster. The staff signers must also be added to the MajikKeySigningProvider with their distinct signer IDs, key IDs, roles, and Majik Key handles.

Example provider configuration:

~~~ts
const staffOneId = parseSignerId("gate-staff-01");
const staffTwoId = parseSignerId("gate-staff-02");

const staffOneKey = await keyStore.loadUnlocked("gate-staff-01");
const staffTwoKey = await keyStore.loadUnlocked("gate-staff-02");

const staffSignerProvider = new MajikKeySigningProvider({
  signers: [
    {
      signerId: authoritySignerId,
      keyId: authorityKeyId,
      role: "authority",
      principalId: authorityId,
      key: authorityKey,
      algorithms: requiredAlgorithms,
    },
    {
      signerId: issuerSignerId,
      keyId: issuerKeyId,
      role: "issuer",
      principalId: issuerId,
      key: issuerKey,
      algorithms: requiredAlgorithms,
    },
    {
      signerId: staffOneId,
      keyId: parseAuthorityKeyId("staff-key-01"),
      role: "staff",
      key: staffOneKey,
      algorithms: requiredAlgorithms,
    },
    {
      signerId: staffTwoId,
      keyId: parseAuthorityKeyId("staff-key-02"),
      role: "staff",
      key: staffTwoKey,
      algorithms: requiredAlgorithms,
    },
  ],
  authorities: [{ authorityId, signerId: authoritySignerId }],
});

const staffSdk = new MajikTicket({
  issuer: new MajikTicketIssuer(
    new MajikTicketIssuanceCoordinator({
      signerProvider: staffSignerProvider,
      authorityProvider: staffSignerProvider,
      trustResolver: authorityTrust,
      rosterResolver: authorityTrust,
    }),
  ),
});
~~~

Use the same provider instance to construct the issuance coordinator. Then require both staff IDs in the ticket policy:

~~~ts
const staffSigningPolicy = {
  ...signingPolicy,
  staff: {
    mode: "explicit" as const,
    requiredSignerIds: [staffOneId, staffTwoId],
  },
};

let pending = await staffSdk.issueInPersonEvent({
  authorityId,
  issuerId,
  validity: { expiresAt: "2027-04-02T15:59:59.999Z" },
  usage: { mode: "single" },
  signingPolicy: staffSigningPolicy,
  profileData: {
    eventId,
    scheduleRevisionAtIssue: 1,
    access: {
      mode: "dates",
      timeZone: "Asia/Manila",
      dates: ["2027-04-02"],
    },
    partySize: 1,
  },
});

for (const staffSignerId of [staffOneId, staffTwoId]) {
  pending = await staffSdk.issuer.collectSignature(pending, staffSignerId);
}

const approvedTicket = await staffSdk.issuer.finalize(pending);
await ticketStorage.write("staff-approved.mjktix", await sdk.serialize(approvedTicket));
~~~

The coordinator checks that every requested staff member is currently authorized in the authenticated roster. It verifies the collected proofs again before finalization. For an all-of group, every roster member in the group is required; for a threshold group, only the configured number of distinct approved staff signatures is required.

In a multi-user system, do not let one shared organizer account impersonate staff. Each staff action should be authenticated by your application and mapped to that staff member's own signer key.

## 10. Authorize a ticket holder in your app

There are two separate holder arrangements:

**Bearer ticket:** the attendee presents the ticket. Your scanner verifies its signatures and entitlements, then checks the expected event, gate, date/session, current revocation state, and use allowance. A bearer ticket can be copied.

**Bound-holder ticket:** the ticket contains a holder reference and public-key fingerprint. Your application authenticates the attendee through its own sign-in or identity flow, resolves the expected holder fingerprint from a trusted source, and supplies that value to the verifier. The ticket is not bound to a device.

Example holder policy:

~~~ts
const holderSignerId = parseSignerId("attendee-holder-signer");

const holderPolicy = {
  mode: "bound" as const,
  holderRef: "attendee-account-482",
  publicKeyFingerprint: attendeePublicKeyFingerprint,
  acceptance: "required" as const,
};

// The configured issuer's SignerProvider must route this signer to a
// holder-controlled signing step. Do not load an attendee's private key into
// an organizer server merely to make this call succeed.
let holderPending = await sdk.issueInPersonEvent({
  authorityId,
  issuerId,
  validity: { expiresAt: "2027-04-02T15:59:59.999Z" },
  usage: { mode: "single" },
  signingPolicy,
  holderPolicy,
  profileData: {
    eventId,
    scheduleRevisionAtIssue: 1,
    access: { mode: "dates", timeZone: "Asia/Manila", dates: ["2027-04-02"] },
    partySize: 1,
  },
});

holderPending = await sdk.issuer.collectSignature(holderPending, holderSignerId);
const holderBoundTicket = await sdk.issuer.finalize(holderPending);
~~~

For required holder acceptance, the issuer's signer provider must be able to resolve the holder signer and use its key during the issuance workflow. The holder's public key must be distinct from the authority, issuer, and staff keys. Do not set acceptance to required unless the complete holder-key signing step is available in your application.

When the attendee checks in, pass the fingerprint authenticated by your identity flow:

~~~ts
const result = await scannerSdk.verifier.verify(ticket, {
  holderPublicKeyFingerprint: authenticatedHolderFingerprint,
  profileContext: {
    expectedEventId: eventConfig.eventId,
    gateId: gateConfig.gateId,
    eventDate: eventClock.currentEventDate(),
  },
  verifierId: scannerId,
});

if (result.status !== "valid") {
  denyAdmission(result);
  return;
}
~~~

The example assumes the scanner has a configured eligibility evaluator for the supplied profileContext. The next section shows the event and gate check.

## 11. Set up ticket verification for scanners

A scanner needs the signed ticket bytes, the authority's independently provisioned root and latest trust data, the current ticket-status records, a trustworthy clock, and application-owned event/gate configuration.

Create a verifier instance for the scanner:

~~~ts
import {
  AuthorityTrustService,
  MajikSignatureAuthorityRecordVerifier,
  MajikTicket,
  MajikTicketVerificationService,
  MAJIK_TICKET_ERROR,
  MajikTicketVerifier,
  type TicketEligibilityEvaluator,
} from "@majikah/majik-ticket";

const scannerTrust = new AuthorityTrustService({
  anchor: await trustStore.readRootAnchor(),
  bundle: await trustStore.readBundle(),
  checkpoint: await trustStore.readCheckpoint(),
  signatureVerifier: new MajikSignatureAuthorityRecordVerifier(),
});

const trustStatus = await scannerTrust.verifyBundle();
if (trustStatus.status !== "authenticated") {
  throw new Error("Scanner authority trust is not current.");
}

const eligibilityEvaluator: TicketEligibilityEvaluator = {
  async evaluate(ticket, context) {
    const caller = context.callerContext as {
      expectedEventId?: string;
      gateId?: string;
      eventDate?: string;
      sessionId?: string;
    } | undefined;

    if (ticket.profile.id !== "event-entry" || !caller) {
      return {
        status: "denied",
        ticketId: ticket.ticketId,
        reasonCode: MAJIK_TICKET_ERROR.TICKET_NOT_ELIGIBLE,
        reasons: ["This scanner requires event-entry claims and trusted event context."],
      };
    }

    const claims = ticket.profileData as {
      eventId: string;
      gateId?: string;
      access:
        | { mode: "dates"; timeZone: string; dates: readonly string[] }
        | { mode: "sessions"; sessionIds: readonly string[] };
    };

    if (claims.eventId !== caller.expectedEventId) {
      return {
        status: "denied",
        ticketId: ticket.ticketId,
        reasonCode: MAJIK_TICKET_ERROR.TICKET_NOT_ELIGIBLE,
        reasons: ["Ticket is for a different event."],
      };
    }

    if (claims.gateId && claims.gateId !== caller.gateId) {
      return {
        status: "denied",
        ticketId: ticket.ticketId,
        reasonCode: MAJIK_TICKET_ERROR.TICKET_NOT_ELIGIBLE,
        reasons: ["Ticket is not assigned to this gate."],
      };
    }

    const accessAllowed =
      claims.access.mode === "dates"
        ? caller.eventDate !== undefined && claims.access.dates.includes(caller.eventDate)
        : caller.sessionId !== undefined && claims.access.sessionIds.includes(caller.sessionId);

    if (!accessAllowed) {
      return {
        status: "denied",
        ticketId: ticket.ticketId,
        reasonCode: MAJIK_TICKET_ERROR.TICKET_NOT_ELIGIBLE,
        reasons: ["Ticket does not allow access on this date or session."],
      };
    }

    return {
      status: "authorized",
      ticketId: ticket.ticketId,
      reasons: ["Event, gate, and signed access claims match."],
    };
  },
};

const verificationService = new MajikTicketVerificationService({
  trustResolver: scannerTrust,
  rosterResolver: scannerTrust,
  statusResolver: scannerTrust,
  authorityContextResolver: scannerTrust,
  // Supply an independently authenticated holder-key resolver when using
  // bound-holder tickets. It must not trust keys supplied by the ticket itself.
  holderSignerResolver: holderTrustResolver,
  eligibilityEvaluator,
});

const scannerSdk = new MajikTicket({
  verifier: new MajikTicketVerifier(verificationService),
});
~~~

For an actual scanner, load expectedEventId, gateId, eventDate, and sessionId from authenticated scanner configuration—not from the ticket or QR code. Compute eventDate using the IANA time zone defined by the event's verified configuration. Reject if that context is unavailable.

The SDK requires current authority trust, the correct historical signer roster, and signed status records. The eligibility evaluator then checks the application's own rules. If any required evidence is missing or stale, verification must not result in a pass.

## 12. Redeem only after verification

If your admission model enforces single-use or limited-use tickets, record the use separately from signature verification. The redemption store must coordinate the scanners that share the same admission inventory.

For a local Node.js deployment, FileRedemptionStore can provide same-host atomic storage:

~~~ts
import { FileRedemptionStore } from "@majikah/majik-ticket/node";

const redemptionStore = new FileRedemptionStore({
  filePath: "./data/event-redemptions.json",
});

await redemptionStore.initialize();
~~~

Create MajikTicketRedeemer with this store and an application-provided TicketRedemptionReceiptSigner, then expose it on your MajikTicket instance. A receipt signer is a separate operator key used to sign admission records.

Do not use independent local files as though they were one global ledger. For multiple disconnected scanners, choose a shared transaction service, partition admission quotas deliberately, or design and verify receipt synchronization before relying on global one-use enforcement.

For a retry, persist the exact attempt created by createAttempt() and reuse it. Do not create another redemption ID after a timeout until the first result has been resolved.

## 13. Issue tickets quickly from the CLI

The two command-line tools have different jobs:

1. Majik Key generates the organizer's encrypted key account.
2. MajikTicket uses the organizer's already-configured provider module to issue tickets.

Generate a key:

~~~sh
npx @majikah/majik-key generate
~~~

Configure your host provider path:

~~~sh
export MAJIK_TICKET_CLI_PROVIDER="$PWD/ticket-cli-provider.mjs"
~~~

PowerShell:

~~~powershell
$env:MAJIK_TICKET_CLI_PROVIDER = (Resolve-Path .\ticket-cli-provider.mjs).Path
~~~

Validate a complete CLI draft JSON file:

~~~sh
mjktix draft validate ./event-ticket-draft.json
~~~

Issue a ticket:

~~~sh
mjktix issue ./event-ticket-draft.json --authority-key-ref keychain:authority-ticket-key --issuer-key-ref keychain:organizer-issuer-key --pending-file ./private-pending-session.json --output ./tickets/admission-001.mjktix
~~~

If the policy requires staff signatures, collect them:

~~~sh
mjktix cosign ./private-pending-session.json --signer-id gate-staff-01 --signer-key-ref keychain:gate-staff-01
mjktix cosign ./private-pending-session.json --signer-id gate-staff-02 --signer-key-ref keychain:gate-staff-02
~~~

Then finalize:

~~~sh
mjktix finalize ./private-pending-session.json --authority-key-ref keychain:authority-ticket-key --issuer-key-ref keychain:organizer-issuer-key --output ./tickets/admission-001.mjktix
~~~

The strings beginning with keychain: are examples of opaque provider references, not hard-coded MajikTicket stores. Your host provider module defines the actual secure key lookup.

## 14. Prepare the public end-user flow

A normal end-user flow can be implemented in your event website or app:

1. The attendee completes registration and payment in your event system.
2. Your organizer service creates a ticket with the correct signed entitlements.
3. The authority and issuer signatures are collected. Any required staff or holder proofs are collected before finalization.
4. Your application serializes the finalized ticket and delivers it to the attendee using your normal secure delivery channel.
5. The attendee opens the ticket in your app or presents its QR/downloaded ticket file.
6. The scanner loads the trusted event and gate configuration, parses the ticket, and verifies it with the current authority trust and status data.
7. The eligibility evaluator checks event ID, gate, session/date, holder fingerprint, and any event-specific restrictions.
8. If verification is valid, your admission service performs the atomic redemption and records the signed receipt.
9. Your UI displays an admission confirmation only after the redemption operation succeeds.

Keep tickets, redemption attempts, receipts, trust bundles, and scanner configuration under their correct access controls. Do not let the attendee choose the scanner's expected event ID, gate, or trust root.

## 15. Quick reference: what the SDK does and does not do

| Operation | MajikTicket provides | Your application must provide |
| --- | --- | --- |
| Key generation | Majik Key adapter integration and CLI workflow | Key creation, recovery procedure, secure storage, and key unlock authorization. |
| Organizer setup | Issuer and authority provider contracts | Authority root, signed manifest/roster, issuer delegation, and checkpoint provisioning. |
| Ticket issue | Draft creation and signing coordinator | Event data, inventory, signer keys, policy, and ticket delivery. |
| Staff co-sign | Policy and proof-collection workflow | Staff authentication, authorized roster entries, and each staff member's key. |
| Holder binding | Holder policy and signer resolution port | Holder identity proofing, trusted fingerprint lookup, and holder key signing. |
| Verification | Cryptographic verification and status/trust resolver contracts | Current authority trust, status records, authenticated scanner context, and eligibility rules. |
| Redemption | Atomic store contract, local file adapter, and signed receipt contracts | Shared coordination choice, receipt-signing key, backup/checkpoint process, and retry handling. |
| Online event access | Signed online attendance mode and session claims | Meeting platform, attendee authentication, and private session URL delivery. |
| Multi-day access | Date-based event access and use allowance | Event-local date calculation and per-day admission policy. |

If a required provider or trust input is absent, stop the operation. Do not work around missing trust by accepting ticket-contained keys, metadata, or attendee-supplied context.
