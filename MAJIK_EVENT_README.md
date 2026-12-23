# MajikEvent Integration Guide

**Purpose:** Define how a higher-level MajikEvent library or application should compose MajikTicket for event authority, event context, ticket issuance, admission verification, and redemption.

**Status:** This is an integration contract and implementation guide. It documents existing MajikTicket APIs and the responsibilities of a future MajikEvent implementation. It does not claim that the MajikEvent package or its proposed classes already exist.

Related repositories:
- [MajikEvent](https://github.com/Majikah/majik-event) — event domain and event-owned authority.
- [MajikKey](https://github.com/Majikah/majik-key) — key generation, encrypted key accounts, and key handles.
- [MajikTicket](https://github.com/Majikah/majik-ticket) — the ticket protocol, signing, verification, authority records, and redemption contracts.

---

## 1. The integration boundary

MajikEvent is the event-domain layer. MajikTicket is the ticket protocol and ticket lifecycle layer. MajikKey owns cryptographic key operations.

The intended dependency direction is:

~~~text
Event Platform / Application
          |
          v
      MajikEvent
       /      \
      v        v
  MajikKey  MajikTicket
               |
               v
    MJKTIX ticket document,
    signer coordination, authority
    records, verification and redemption
~~~

| Responsibility | Owner |
|---|---|
| Event identity and event lifecycle | MajikEvent |
| Event details, dates, sessions, schedule revisions, venue and content | MajikEvent |
| Dedicated event-owned authority key | MajikEvent composes MajikKey |
| Key generation, recovery, encryption, unlock and private-key operations | MajikKey |
| Ticket document format, protocol validation and serialization | MajikTicket |
| Ticket signing policy, proof collection and finalization | MajikTicket |
| Authority manifests, signer roster commitments and ticket status verification | MajikTicket contracts and services, provisioned by the event authority |
| Event-specific eligibility decisions | MajikEvent integration adapter |
| Ticket use limits, atomic redemption and signed receipts | MajikTicket plus the application's chosen store |
| Payments, booking, seat inventory, attendee accounts, ticket delivery and meeting access | Application / event platform |

**Non-negotiable dependency rule:** MajikEvent may depend on MajikTicket. MajikTicket must never import MajikEvent, including type-only imports, build-time references, generated source, or copied event-domain definitions.

MajikEvent must consume the public MajikTicket package exports. It must not copy or reimplement MJKTIX serialization, canonical ticket digests, signature transcripts, authority record formats, ticket profile validation, trust-chain validation, or redemption receipt validation.

## 2. What the integration must preserve

A MajikEvent implementation should enforce these invariants:

1. One event occurrence has one stable EventId and one dedicated EventAuthority.
2. That EventAuthority owns one MajikKey identity. A single MajikKey fingerprint must not be assigned to multiple events.
3. EventId, AuthorityId, MajikKey fingerprint, AuthorityKeyId, SignerId, schedule revision, and authority-context revision are different identifiers.
4. MajikEvent does not expose the event's general-purpose MajikKey handle as a mutable public property.
5. A locked event key cannot sign. No fallback to a different event key or an application-wide key is allowed.
6. Recovery phrases, vault passphrases, raw private keys, and dangerous key JSON never enter event serialization, ticket claims, display metadata, errors, or logs.
7. Event admission uses the existing MajikTicket `event-entry@1` profile. Do not invent an `event-entry@2` profile for MajikEvent.
8. Event display metadata is not an authorization source. Admission facts belong in signed profile claims and authenticated event context.
9. Ticket expiry is immutable. Event schedule changes do not extend the signed validity window.
10. Ticket parsing, cryptographic verification, eligibility, and redemption are separate operations.

## 3. Upstream MajikTicket APIs to use

The following are public exports from the MajikTicket root package unless marked as a subpath.

| API | Purpose in the event integration |
|---|---|
| `MajikTicket` | Public ticket facade for draft creation, issue helpers, parsing and serialization. |
| `MajikTicketIssuanceCoordinator` | Multi-party V1 ticket issuance workflow. |
| `MajikTicketIssuer` | Issuance facade injected into `MajikTicket`. |
| `MajikTicketVerificationService` | Concrete verification service configured with trust, roster, status, holder, context and eligibility providers. |
| `MajikTicketVerifier` | Verification facade injected into `MajikTicket`. |
| `MajikTicketRedeemer` | Stateful redemption boundary. |
| `MajikKeySigningProvider` | Adapts MajikKey handles to the ticket signer and authority-provider ports. |
| `createTicketAuthorityIdentity()` | Creates the public X25519 authority identity that matches an authority signer descriptor and MajikKey handle. |
| `MajikKeyAuthorityRecordCrypto` | Signs and verifies purpose-separated authority records with an authority MajikKey handle. |
| `MajikSignatureAuthorityRecordVerifier` | Verifies authority records using authenticated public signer descriptors; it does not need a private key. |
| `AuthorityTrustService` | Validates the out-of-band trust anchor, manifest chain, status chain, context chain and rollback checkpoint. |
| `signAuthorityManifest()` | Creates an authority-signed manifest. |
| `signTicketStatusUpdate()` | Creates a signed cumulative ticket-status snapshot. |
| `signAuthorityContextUpdate()` | Creates a signed profile-context update. |
| `createAuthoritySignerRosterDigest()` | Calculates the canonical commitment for a public signer roster. |
| `digestSignedAuthorityContextUpdate()` | Calculates the digest used to pin an authority-context revision in a ticket. |
| `TicketAuthorityProvider` | Port for resolving the public authority identity and signing authority-purpose ticket statements. |
| `SignerProvider` | Port for resolving signer identities and signing issuer, staff or holder statements. |
| `AuthoritySignerRosterResolver` | Supplies the exact authenticated signer roster requested by a ticket. |
| `TrustResolver` | Supplies authority and signer trust from independent local trust material. |
| `AuthorityContextResolver` | Supplies current/stale/missing/incomplete/forked/invalid event context. |
| `TicketStatusResolver` | Supplies current authenticated active/revoked ticket status. |
| `TicketEligibilityEvaluator` | Applies event-specific admission rules after the cryptographic and trust checks. |
| `FileRedemptionStore` | Node.js local-file adapter, imported from `@majikah/majik-ticket/node`. |

The key-backed adapter uses `MajikKey` from `@majikah/majik-key`. Algorithm identifiers such as `KeyId.ED25519` and `KeyId.ML_DSA_87` also come from that package.

~~~ts
import { MajikKey, KeyId } from "@majikah/majik-key";

import {
  AuthorityTrustService,
  MajikKeyAuthorityRecordCrypto,
  MajikKeySigningProvider,
  MajikSignatureAuthorityRecordVerifier,
  MajikTicket,
  MajikTicketIssuanceCoordinator,
  MajikTicketIssuer,
  MajikTicketVerificationService,
  MajikTicketVerifier,
  MajikTicketRedeemer,
  createTicketAuthorityIdentity,
  createAuthoritySignerRosterDigest,
  signAuthorityManifest,
  signTicketStatusUpdate,
  signAuthorityContextUpdate,
  digestSignedAuthorityContextUpdate,
} from "@majikah/majik-ticket";

import { FileRedemptionStore } from "@majikah/majik-ticket/node";
~~~

The snippets below use the current public API contracts as implemented in MajikTicket. Functions such as `eventRepository.load...`, `trustPublisher.publish...`, `scannerConfig.read...`, and `secretStore.unlock...` are application-owned integration points, not MajikTicket exports.

## 4. Identity mapping

Keep each identifier in its own field and use the MajikTicket parsers rather than creating duplicate branded types.

| Identifier | Created / validated by | Meaning |
|---|---|---|
| `EventId` | `parseEventId()` | Stable UUIDv4 identifier for one event occurrence. |
| `AuthorityId` | `parseAuthorityId()` | Stable principal representing the event authority. |
| MajikKey fingerprint | MajikKey | Cryptographic identity of the event-owned key account. |
| `AuthorityKeyId` | `parseAuthorityKeyId()` | Identifies a particular authority signing key in the manifest/rotation history. |
| `SignerId` | `parseSignerId()` | Identifies an authority, issuer, staff member, or holder signer. |
| `IssuerId` | `parseIssuerId()` | Identifies the delegated ticket-issuing principal. |
| Schedule revision | MajikEvent | Revision of the event schedule. |
| Authority-context revision | MajikTicket | Revision in the signed authority-context chain. |

A reschedule does not create a new EventId. An authority key rotation does not create a new EventId or AuthorityId. A genuinely different event occurrence receives a new EventId and a separate event authority/key.

## 5. Create the event-owned MajikKey

MajikEvent should privately own the key handle through an `EventAuthority`. The event's public API may expose the public authority identity, key fingerprint, lock state, and controlled lock/unlock operations, but should not expose arbitrary private-key access.

MajikKey supports several explicit input paths. The generation flow shown below is an upstream MajikKey operation, not a MajikTicket operation.

~~~ts
import { MajikKey } from "@majikah/majik-key";

// Use a password manager, OS credential store or controlled key vault.
// Do not hard-code this value or commit it to source control.
const vaultPassphrase = await secretStore.read("event-authority-passphrase");

const recoveryPhrase = await MajikKey.generateMnemonic(256);

const eventKey = await MajikKey.create(
  recoveryPhrase,
  vaultPassphrase,
  "MajikEvent Authority",
);

if (eventKey.isLocked || !eventKey.isCoreComplete) {
  throw new Error("Event authority key is not ready for use.");
}

// The recovery phrase is a one-time creation result.
// Present it securely and guide the owner through a backup confirmation.
// Never add it to the event object or persist it beside the encrypted account.
return {
  eventKey,
  recoveryPhrase,
};
~~~

Other key-source cases should be explicit:

| Source | MajikKey operation | Required behavior |
|---|---|---|
| Generate | `generateMnemonic(256)`, then `MajikKey.create()` | Creates a 24-word phrase. Return it once; do not retain it. |
| Existing mnemonic | `MajikKey.create(mnemonic, passphrase, label)` | Accept only a valid supported mnemonic (12 or 24 words) and a required vault passphrase. |
| Existing instance | Adopt the supplied `MajikKey` | Require a real MajikKey instance, unlocked and core-complete. Do not silently unlock it. |
| Dangerous JSON | `MajikKey.fromDangerousJSON()` | Only through an explicit dangerous-import path. Treat the input as transient unencrypted private-key material. |

For protected persistence, use MajikKey's normal encrypted JSON account representation. Treat it as protected account data. Rehydrated accounts must be explicitly unlocked before signing. Dangerous JSON is not an ordinary persistence format.

The standard MajikKey core key set includes X25519 identity, Ed25519 signing, ML-KEM-768, and ML-DSA-87 signing. MajikTicket's signing adapter selects only signature algorithms supported by both the specific MajikKey account and Majik Signature's active algorithm registry.

## 6. Configure event authority, issuer and staff signers

The authority and issuer are always separate signing identities. Staff signatures can add approvals but cannot replace either mandatory signer.

The following example uses two independent MajikKey accounts. In production these handles should be unlocked by a protected signer service only for the required operation.

~~~ts
import { MajikKey, KeyId } from "@majikah/majik-key";
import {
  MajikKeySigningProvider,
  parseAuthorityId,
  parseAuthorityKeyId,
  parseIssuerId,
  parseSignerId,
} from "@majikah/majik-ticket";

const authorityId = parseAuthorityId(eventRecord.authorityId);
const issuerId = parseIssuerId(issuerRecord.issuerId);

const authoritySignerId = parseSignerId("event-authority");
const issuerSignerId = parseSignerId("event-issuer");

const authorityKeyId = parseAuthorityKeyId("event-authority-key-1");
const issuerKeyId = parseAuthorityKeyId("event-issuer-key-1");

const authorityKey: MajikKey = await keyVault.loadUnlocked("event-authority");
const issuerKey: MajikKey = await keyVault.loadUnlocked("event-issuer");

const requiredAlgorithms = [
  KeyId.ED25519,
  KeyId.ML_DSA_87,
] as const;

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
~~~

`MajikKeySigningProvider` implements both `SignerProvider` and `TicketAuthorityProvider`. It resolves public signer descriptors from the MajikKey handles and keeps private-key operations behind those handles.

Add a staff binding only after the authority has enrolled that staff identity in its signed roster:

~~~ts
const staffSignerId = parseSignerId("gate-staff-01");
const staffKeyId = parseAuthorityKeyId("gate-staff-key-1");
const staffKey: MajikKey = await keyVault.loadUnlocked("gate-staff-01");

const signerProviderWithStaff = new MajikKeySigningProvider({
  signers: [
    // Include the authority and issuer bindings from the previous example.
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
      signerId: staffSignerId,
      keyId: staffKeyId,
      role: "staff",
      key: staffKey,
      algorithms: requiredAlgorithms,
    },
  ],
  authorities: [{ authorityId, signerId: authoritySignerId }],
});
~~~

Do not use one MajikKey fingerprint for multiple signer IDs or roles. The authority roster, key IDs, public fingerprints, principal IDs, scopes, and algorithm capabilities must agree with the configured provider. For a two-staff policy, define two distinct staff signer IDs, two distinct key IDs, and two independent MajikKey handles; add both bindings to the provider. The single staff binding above is a template to repeat, not a shared key for multiple people.

**Important for staff issuance:** adding staff to the local provider is not enough. First publish a new authority manifest revision whose signed roster includes those staff identities, then distribute the updated bundle and checkpoint to issuers/scanners. Rebuild the issuance runtime against that current trust bundle. The ticket signing policy must pin the updated roster version and digest.

~~~ts
const staffAuthorityTrust = new AuthorityTrustService({
  anchor: trustAnchor,
  bundle: await trustRepository.readBundle(),
  checkpoint: await trustRepository.readCheckpoint(),
  signatureVerifier: new MajikSignatureAuthorityRecordVerifier(),
});

const staffTrustResult = await staffAuthorityTrust.verifyBundle();
if (staffTrustResult.status !== "authenticated") {
  throw new Error("Staff signer roster is not authenticated.");
}

const staffIssuanceCoordinator = new MajikTicketIssuanceCoordinator({
  signerProvider: signerProviderWithStaff,
  authorityProvider: signerProviderWithStaff,
  trustResolver: staffAuthorityTrust,
  rosterResolver: staffAuthorityTrust,
});

const staffTicketSdk = new MajikTicket({
  issuer: new MajikTicketIssuer(staffIssuanceCoordinator),
});
~~~


## 7. Provision the authority trust chain

This is the most important integration boundary. A ticket does not establish its own authority. The event owner must establish a root trust identity and provision that root to ticket issuers and scanners through a channel independent of presented tickets.

MajikTicket provides the record shapes, signing functions, and local validator. MajikEvent or the deploying application owns the lifecycle and secure distribution of authority records.

### 7.1 Create the public authority identity

~~~ts
import {
  createTicketAuthorityIdentity,
} from "@majikah/majik-ticket";

const authoritySigner = await signerProvider.resolveSigner(authoritySignerId);
if (!authoritySigner) {
  throw new Error("Configured authority signer could not be resolved.");
}

const authorityIdentity = createTicketAuthorityIdentity(
  authorityId,
  authorityKey,
  authoritySigner,
);
~~~

The authority identity contains public X25519 identity material and references the matching authority signing descriptor. It is not a private-key export.

### 7.2 Create the authority-record signer

~~~ts
import { MajikKeyAuthorityRecordCrypto } from "@majikah/majik-ticket";

const authorityRecordSigner = new MajikKeyAuthorityRecordCrypto({
  key: authorityKey,
  identity: authoritySigner,
});
~~~

This adapter signs authority manifests, key transitions, ticket-status updates, and authority-context updates with a purpose-specific content type. It does not replace the ticket issuance coordinator.

### 7.3 Create the initial signer roster

The roster is the authority-approved list of public signer identities. It should include the authority signer, every issuer signer, and any staff or holder signers the authority authorizes. The short example below contains only the two mandatory roles; add every staff/holder descriptor before calculating the digest and signing the manifest. A signed roster is immutable: when membership changes, create a new roster version and a new authority manifest revision rather than editing an existing snapshot.

~~~ts
import {
  createAuthoritySignerRosterDigest,
  type AuthoritySignerRosterSnapshot,
} from "@majikah/majik-ticket";

const issuerSigner = await signerProvider.resolveSigner(issuerSignerId);
if (!issuerSigner) {
  throw new Error("Configured issuer signer could not be resolved.");
}

const issuedAt = new Date().toISOString();
const validUntil = "2027-12-31T23:59:59.999Z";

const rosterBody = {
  authorityId,
  version: "1",
  issuedAt,
  expiresAt: validUntil,
  signers: [authoritySigner, issuerSigner],
  groups: [],
};

const roster: AuthoritySignerRosterSnapshot = {
  ...rosterBody,
  digest: createAuthoritySignerRosterDigest(rosterBody),
};
~~~

For a staff-enabled event, add each staff identity to `signers` and create an authority-approved `groups` entry if the ticket policy uses `all-of` or `threshold`. A name in an application database is not an authorized signer until its public identity is in an authenticated roster.

### 7.4 Sign the initial authority manifest

The authority manifest authenticates the active authority identity, roster, issuer delegations, metadata origins and freshness policy.

~~~ts
import {
  AUTHORITY_MANIFEST_SCHEMA,
  AUTHORITY_MANIFEST_VERSION,
  TICKET_ISSUANCE_SCOPE,
  signAuthorityManifest,
  type AuthorityManifestPayload,
} from "@majikah/majik-ticket";

const manifestPayload: AuthorityManifestPayload = {
  schema: AUTHORITY_MANIFEST_SCHEMA,
  version: AUTHORITY_MANIFEST_VERSION,
  authorityId,
  revision: 1,
  issuedAt,
  validUntil,
  signer: authoritySigner,
  authority: authorityIdentity,
  roster,
  issuerDelegations: [
    {
      issuerId,
      signerId: issuerSignerId,
      scopes: [TICKET_ISSUANCE_SCOPE],
      notBefore: issuedAt,
      expiresAt: validUntil,
    },
  ],
  metadataOrigins: [],
  policy: {
    manifestMaxAgeMs: 24 * 60 * 60 * 1000,
    statusMaxAgeMs: 5 * 60 * 1000,
    contextMaxAgeMs: 15 * 60 * 1000,
    maxClockSkewMs: 60 * 1000,
    auditRetentionDays: 365,
    receiptRetentionDays: 365,
  },
};

const signedManifest = await signAuthorityManifest(
  manifestPayload,
  authorityRecordSigner,
);
~~~

The issuer delegation is explicit and time-bounded. A signer with role `issuer` is not automatically authorized to issue tickets; the signed manifest must grant the required scope at the ticket's issuance time.

The time limits above are example policy values, not universal defaults. Choose freshness and retention limits that match the event's risk, offline duration, audit obligations and scanner update cadence.

### 7.5 Publish a fresh initial ticket-status snapshot

A trust bundle with no status snapshot cannot establish that a ticket is active. `AuthorityTrustService.resolveStatus()` returns `missing` when no authenticated status update is provisioned.

Create a signed cumulative status update, initially with an empty revocation list:

~~~ts
import {
  TICKET_STATUS_UPDATE_SCHEMA,
  signTicketStatusUpdate,
  type TicketStatusUpdatePayload,
} from "@majikah/majik-ticket";

const statusPayload: TicketStatusUpdatePayload = {
  schema: TICKET_STATUS_UPDATE_SCHEMA,
  version: 1,
  authorityId,
  revision: 1,
  issuedAt,
  validUntil,
  signer: authoritySigner,
  revokedTickets: [],
};

const signedStatusUpdate = await signTicketStatusUpdate(
  statusPayload,
  authorityRecordSigner,
);
~~~

Later status snapshots are cumulative and append-only. Every previously revoked ticket must remain in the revocation set. Revocation is terminal; do not remove a revoked ticket from a later snapshot.

### 7.6 Publish the initial event context

Use the generic `event-entry@1` profile descriptor and put event-specific state in a versioned JSON-compatible payload. The payload is authenticated by the event authority, not copied from an attendee's ticket.

~~~ts
import {
  AUTHORITY_CONTEXT_UPDATE_SCHEMA,
  signAuthorityContextUpdate,
  type AuthorityContextUpdatePayload,
} from "@majikah/majik-ticket";

const profile = { id: "event-entry", version: 1 } as const;

const contextPayload: AuthorityContextUpdatePayload = {
  schema: AUTHORITY_CONTEXT_UPDATE_SCHEMA,
  version: 1,
  authorityId,
  profile,
  revision: 1,
  issuedAt,
  effectiveAt: issuedAt,
  validUntil,
  signer: authoritySigner,
  state: "active",
  payload: {
    eventId: eventRecord.eventId,
    scheduleRevision: 1,
    eventStatus: "published",
    timeZone: "Asia/Manila",
    allowedAttendanceModes: ["in-person", "online", "hybrid"],
  },
};

const signedContextUpdate = await signAuthorityContextUpdate(
  contextPayload,
  authorityRecordSigner,
);
~~~

Use context for facts that may change while tickets already exist: cancellation, active event status, current schedule information, allowed gates, session state, or an event policy revision. Keep the signed ticket claims as the immutable statement of what was issued to a holder.

### 7.7 Build and validate the trust bundle

~~~ts
import {
  AuthorityTrustService,
  MajikSignatureAuthorityRecordVerifier,
  digestSignedAuthorityContextUpdate,
  type AuthorityTrustAnchor,
  type AuthorityTrustBundle,
} from "@majikah/majik-ticket";

const trustBundle: AuthorityTrustBundle = {
  schema: "MJKTIX-AUTHORITY-TRUST-BUNDLE",
  version: 1,
  authorityId,
  manifests: [signedManifest],
  statusUpdates: [signedStatusUpdate],
  contextUpdates: [signedContextUpdate],
};

// This root anchor must be distributed separately from trustBundle.
// It is not discovered from a ticket and is not authenticated by itself.
const trustAnchor: AuthorityTrustAnchor = {
  schema: "MJKTIX-AUTHORITY-TRUST-ANCHOR",
  version: 1,
  authorityId,
  rootSigner: authoritySigner,
  rootAuthority: authorityIdentity,
  provisionedAt: issuedAt,
  minimumManifestRevision: 1,
};

const authorityTrust = new AuthorityTrustService({
  anchor: trustAnchor,
  bundle: trustBundle,
  signatureVerifier: new MajikSignatureAuthorityRecordVerifier(),
});

const trustResult = await authorityTrust.verifyBundle();
if (trustResult.status !== "authenticated") {
  throw new Error("The event authority bundle is not current: " + trustResult.reason);
}

const rollbackCheckpoint = await authorityTrust.getCheckpoint();

// Persist this checkpoint separately from trustBundle.
// A replaceable bundle must not be able to roll back its own checkpoint.
await trustRepository.storeRootAnchor(trustAnchor);
await trustRepository.storeBundle(trustBundle);
await trustRepository.storeCheckpoint(rollbackCheckpoint);
~~~

The initial trust anchor must be established out of band: for example, verified by an owner/admin ceremony and delivered to the scanner fleet through a controlled provisioning channel. Do not put a root anchor only inside the same bundle it is meant to authenticate.

When an authority bundle is updated, validate it against the same independently provisioned root and the previously stored checkpoint. Save the new checkpoint separately after the operator accepts the new authenticated revision. A stale, invalid, forked, or rolled-back bundle must stop issuance/verification rather than trigger fallback trust.

## 8. Map an event to the event-entry@1 profile

MajikEvent decides event policy and produces event facts. MajikTicket receives a validated signed entitlement snapshot.

| Event-domain concept | MajikTicket signed claim / reference | Notes |
|---|---|---|
| Stable event identity | `profileData.eventId` | Reuse the event's canonical EventId. |
| Schedule state at issue | `profileData.scheduleRevisionAtIssue` | Event schedule counter; not the authority-context revision. |
| Attendance channel | `profileData.attendanceMode` | `in-person`, `online`, or `hybrid`. |
| Allowed event dates | `profileData.access` with `mode: "dates"` | Includes an IANA time zone and an explicit date list. |
| Allowed sessions | `profileData.access` with `mode: "sessions"` | Includes stable event-owned session IDs. |
| Total admitted persons | `profileData.partySize` | Includes the primary ticket holder. |
| Seats | `profileData.seatAssignments` | Optional; when supplied the list must satisfy profile validation for party size. |
| Gate restriction | `profileData.gateId` | Gate ID must be interpreted against trusted scanner configuration. |
| Admission class / section | `profileData.admissionClass`, `section` | Signed admission claims. |
| Add-ons / inclusions | `profileData.inclusions` | Signed item, quantity, source, and redemption scope. |
| Current event state | `authorityContext` reference | Points to an independently authenticated signed context chain. |
| Event title, image, venue label | Outer `metadata` | Display-only. Not evidence of admission rights. |

`EventTicketEntitlementProfileData` requires `attendanceMode`, `access`, and `partySize`. The convenience issue methods set attendanceMode for you, so the `profileData` object passed to `issueInPersonEvent`, `issueOnlineEvent`, or `issueHybridEvent` must omit attendanceMode.

The ticket's `usage` policy controls the total redemption allowance. It does not replace event eligibility rules for which date, session or gate the ticket may be used.

## 9. Create the ticket issuance runtime

Use the authenticated roster revision returned by the trust service to pin the ticket signing policy:

~~~ts
import {
  MajikTicket,
  MajikTicketIssuanceCoordinator,
  MajikTicketIssuer,
} from "@majikah/majik-ticket";

const verifiedTrust = await authorityTrust.verifyBundle();
if (verifiedTrust.status !== "authenticated") {
  throw new Error("Cannot issue tickets from stale or untrusted authority data.");
}

const signingPolicy = {
  authoritySignerId,
  issuerSignerId,
  authorityKeyId,
  issuerKeyId,
  requiredAlgorithms: [...requiredAlgorithms],
  roster: {
    version: verifiedTrust.roster.version,
    digest: verifiedTrust.roster.digest,
  },
  staff: { mode: "none" as const },
};

const issuanceCoordinator = new MajikTicketIssuanceCoordinator({
  signerProvider,
  authorityProvider: signerProvider,
  trustResolver: authorityTrust,
  rosterResolver: authorityTrust,
});

const ticketSdk = new MajikTicket({
  issuer: new MajikTicketIssuer(issuanceCoordinator),
});
~~~

The coordinator resolves the authority and issuer identities against trusted data, verifies delegation and roster membership, and collects the mandatory issuer and authority proofs. The pending handle is process-local and does not contain private keys.

## 10. Issue a reserved-seat event ticket

MajikEvent must check the event's seat inventory before issuing a seat entitlement. MajikTicket signs the seat claim; it is not the inventory database and does not prevent two separate booking flows from selling the same seat.

~~~ts
import { parseEventId } from "@majikah/majik-ticket";

const eventId = parseEventId(eventRecord.eventId);

const eventContextReference = {
  authorityId,
  profile: { id: "event-entry", version: 1 },
  revision: 1,
  digest: digestSignedAuthorityContextUpdate(signedContextUpdate),
};

const pending = await ticketSdk.issueInPersonEvent({
  authorityId,
  issuerId,
  validity: {
    expiresAt: "2027-04-02T15:59:59.999Z",
  },
  usage: { mode: "single" },
  signingPolicy,
  authorityContext: eventContextReference,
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

const finalizedTicket = await ticketSdk.issuer.finalize(pending);
const ticketBytes = await ticketSdk.serialize(finalizedTicket);
await ticketDelivery.storeForAttendee(attendeeId, ticketBytes);
~~~

The timestamp example uses UTC fields; the metadata `timeZone` is a display/event-local hint. Calculate actual UTC values from the event's canonical schedule. Do not assume that an ISO timestamp without an offset means Manila time.

If a ticket requires additional staff or holder proofs, do not finalize it until every required participant has signed (see the next section).

## 11. Require multiple staff members to co-sign

The authority must first include each staff signer in its authenticated roster and, for group policies, assign the staff signer IDs to an authenticated group.

For an explicit two-person policy:

~~~ts
const staffPolicy = {
  ...signingPolicy,
  roster: {
    version: staffTrustResult.roster.version,
    digest: staffTrustResult.roster.digest,
  },
  staff: {
    mode: "explicit" as const,
    requiredSignerIds: [staffOneSignerId, staffTwoSignerId],
  },
};

let pendingWithStaff = await staffTicketSdk.issueInPersonEvent({
  authorityId,
  issuerId,
  validity: { expiresAt: "2027-04-02T15:59:59.999Z" },
  usage: { mode: "single" },
  signingPolicy: staffPolicy,
  authorityContext: eventContextReference,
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
  },
});

pendingWithStaff = await ticketSdk.issuer.collectSignature(
  pendingWithStaff,
  staffOneSignerId,
);

pendingWithStaff = await ticketSdk.issuer.collectSignature(
  pendingWithStaff,
  staffTwoSignerId,
);

const staffApprovedTicket = await staffTicketSdk.issuer.finalize(pendingWithStaff);
~~~

The available policies are:

| Policy | Effect |
|---|---|
| `{ mode: "none" }` | No extra staff signature. Authority and issuer proofs remain mandatory. |
| `{ mode: "explicit", requiredSignerIds }` | Every listed staff signer must co-sign. |
| `{ mode: "all-of", groupId, rosterVersion }` | Every signer in that authenticated group must co-sign. |
| `{ mode: "threshold", groupId, rosterVersion, requiredCount }` | The configured number of distinct signers from the authenticated group must co-sign. |

A ticket cannot authorize a staff identity that is absent from the authenticated roster. The same staff signer cannot add more than one proof to one issuance.

## 12. Holder binding and acceptance

MajikTicket supports bearer and bound-holder policies.

| Policy | Result | MajikEvent/application responsibility |
|---|---|---|
| Bearer | Possession of the ticket is sufficient for holder binding. It can be copied. | Decide whether bearer admission is acceptable and enforce redemption. |
| Bound | Ticket is bound to a holder reference and public-key fingerprint. | Authenticate the presenter independently and supply the expected public fingerprint. |
| Bound + required acceptance | Holder acceptance is a required issuance proof. | Arrange a holder-controlled signing step before finalization. |

Example policy:

~~~ts
const holderPolicy = {
  mode: "bound" as const,
  holderRef: attendee.publicReference,
  publicKeyFingerprint: attendee.publicKeyFingerprint,
  acceptance: "required" as const,
};
~~~

When holder acceptance is required, the issuance coordinator needs a `HolderSignerResolver` and a signer provider that can perform the holder-controlled signature. Do not load attendee private keys into an organizer service just to satisfy this requirement. Design the integration so the holder signs in a client/device-controlled or separately authorized signer environment.

At verification time, pass the fingerprint authenticated by the application's attendee identity flow:

~~~ts
const verification = await scannerSdk.verifier.verify(ticket, {
  holderPublicKeyFingerprint: authenticatedAttendee.publicKeyFingerprint,
  profileContext: scannerContext,
  verifierId: scannerId,
});
~~~

A public-key binding identifies the holder key, not a physical phone. A copied private key can still be used elsewhere.

## 13. Issue online tickets

Online attendance uses the same event-entry@1 profile. The helper selects the signed attendance mode:

~~~ts
const onlinePending = await ticketSdk.issueOnlineEvent({
  authorityId,
  issuerId,
  validity: { expiresAt: "2027-05-18T15:59:59.999Z" },
  usage: { mode: "single" },
  signingPolicy,
  authorityContext: onlineEventContextReference,
  profileData: {
    eventId: onlineEventId,
    scheduleRevisionAtIssue: 1,
    access: {
      mode: "sessions",
      sessionIds: ["opening-keynote"],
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

const onlineTicket = await ticketSdk.issuer.finalize(onlinePending);
const onlineBytes = await ticketSdk.serialize(onlineTicket);
~~~

Do not put a private meeting URL, access token, password, or reusable join secret in ticket metadata or signed profile claims. After successful verification and any required redemption, the application should authenticate the attendee and obtain the current session URL from its meeting/streaming integration.

## 14. Issue multi-day passes

Use an explicit date allowlist with the event's IANA time zone:

~~~ts
const festivalDates = [
  "2027-06-10",
  "2027-06-11",
  "2027-06-12",
];

const festivalPending = await ticketSdk.issueInPersonEvent({
  authorityId,
  issuerId,
  validity: { expiresAt: "2027-06-12T15:59:59.999Z" },
  usage: {
    mode: "limited",
    maxRedemptions: 3,
  },
  signingPolicy,
  authorityContext: festivalContextReference,
  profileData: {
    eventId: festivalEventId,
    scheduleRevisionAtIssue: 2,
    access: {
      mode: "dates",
      timeZone: "Asia/Manila",
      dates: festivalDates,
    },
    partySize: 1,
    admissionClass: "three-day-pass",
  },
});

const festivalTicket = await ticketSdk.issuer.finalize(festivalPending);
~~~

Important: `maxRedemptions: 3` limits the total number of successful uses to three. It does **not** by itself enforce exactly one use per calendar date. The event eligibility evaluator checks the presented date against the signed date list, but if the product requires one admission per day, the application must additionally enforce per-date uniqueness in its own transaction model or a purpose-built store. Do not claim that the generic ticket use counter supplies per-day quota semantics.

V1 limitation: the signed date allowlist and eligibility evaluator restrict *when* a ticket may be presented, but the V1 redemption store and receipt schema only count ticket-wide uses. They do not atomically enforce one redemption per date, session, or inclusion. The integration must enforce any such scoped consumption in its own transaction model; `maxRedemptions` is not a per-day or per-session quota.

## 15. Implement the event eligibility evaluator

MajikTicket performs cryptographic proof checks, authority and signer trust checks, ticket validity checks, and ticket-status checks. After those checks pass, it calls the optional `TicketEligibilityEvaluator`.

The evaluator is where MajikEvent compares the signed ticket claims to the authenticated target event, the scanner's trusted gate/session configuration, and the latest authenticated event context.

The following is a focused example of the public interface. The `ScannerContext` object is application-defined and must be loaded from authenticated scanner configuration, never from the QR code or presented ticket.

~~~ts
import {
  MAJIK_TICKET_ERROR,
  type TicketEligibilityEvaluator,
} from "@majikah/majik-ticket";

interface ScannerContext {
  readonly expectedEventId: string;
  readonly gateId?: string;
  readonly eventDate?: string;  // Derived using the event's IANA time zone.
  readonly sessionId?: string;  // Selected by trusted scanner/session configuration.
  readonly attendanceMode: "in-person" | "online" | "hybrid";
}

const eventEligibilityEvaluator: TicketEligibilityEvaluator = {
  async evaluate(ticket, context) {
    const caller = context.callerContext as ScannerContext | undefined;

    const denied = (reason: string) => ({
      status: "denied" as const,
      ticketId: ticket.ticketId,
      reasonCode: MAJIK_TICKET_ERROR.TICKET_NOT_ELIGIBLE,
      reasons: [reason],
    });

    const indeterminate = (reason: string) => ({
      status: "indeterminate" as const,
      ticketId: ticket.ticketId,
      reasonCode: MAJIK_TICKET_ERROR.PROFILE_CONTEXT_UNAVAILABLE,
      reasons: [reason],
    });

    if (!caller) return indeterminate("Trusted scanner context is unavailable.");

    if (
      !context.authorityContext ||
      context.authorityContext.freshness !== "current"
    ) {
      return indeterminate("Current authenticated event context is unavailable.");
    }

    const currentContext = context.authorityContext.payload as {
      state?: "active" | "cancelled";
      value?: { eventId?: string };
    };

    if (currentContext.state !== "active") {
      return denied("The event is not currently active.");
    }

    if (ticket.profile.id !== "event-entry") {
      return denied("This scanner only accepts event-entry tickets.");
    }

    const claims = ticket.profileData as {
      eventId: string;
      gateId?: string;
      attendanceMode: "in-person" | "online" | "hybrid";
      access:
        | { mode: "dates"; timeZone: string; dates: readonly string[] }
        | { mode: "sessions"; sessionIds: readonly string[] };
    };

    if (
      claims.eventId !== caller.expectedEventId ||
      currentContext.value?.eventId !== caller.expectedEventId
    ) {
      return denied("Ticket and authenticated event context do not match this event.");
    }

    if (
      claims.attendanceMode !== caller.attendanceMode &&
      claims.attendanceMode !== "hybrid"
    ) {
      return denied("Ticket attendance mode is not accepted at this scanner.");
    }

    if (claims.gateId && claims.gateId !== caller.gateId) {
      return denied("Ticket is not authorized for this gate.");
    }

    const accessAllowed =
      claims.access.mode === "dates"
        ? caller.eventDate !== undefined &&
          claims.access.dates.includes(caller.eventDate)
        : caller.sessionId !== undefined &&
          claims.access.sessionIds.includes(caller.sessionId);

    if (!accessAllowed) {
      return denied("Ticket is not valid for this date or session.");
    }

    return {
      status: "authorized" as const,
      ticketId: ticket.ticketId,
      reasons: ["Ticket matches the authenticated event, date/session, and gate context."],
    };
  },
};
~~~

A production evaluator should also implement the event's exact schedule-amendment rules, cancellation behavior, venue/gate semantics, admission classes, seat requirements, and any inclusion conditions. Use a time source appropriate to the operational risk; do not trust the attendee device clock for admission decisions.

If event context is stale, missing, incomplete, forked or invalid, return an indeterminate/denied result and do not allow entry. Never convert a missing context snapshot into a successful authorization.

## 16. Configure scanner verification

Every scanner needs independently provisioned authority material: root anchor, signed trust bundle, and a monotonic rollback checkpoint stored separately from the replaceable bundle.

~~~ts
import {
  AuthorityTrustService,
  MajikSignatureAuthorityRecordVerifier,
  MajikTicket,
  MajikTicketVerificationService,
  MajikTicketVerifier,
} from "@majikah/majik-ticket";

const scannerTrust = new AuthorityTrustService({
  anchor: await scannerTrustStore.readRootAnchor(),
  bundle: await scannerTrustStore.readBundle(),
  checkpoint: await scannerTrustStore.readCheckpoint(),
  signatureVerifier: new MajikSignatureAuthorityRecordVerifier(),
});

const scannerTrustResult = await scannerTrust.verifyBundle();
if (scannerTrustResult.status !== "authenticated") {
  throw new Error("Scanner trust is not current: " + scannerTrustResult.reason);
}

const verificationService = new MajikTicketVerificationService({
  trustResolver: scannerTrust,
  rosterResolver: scannerTrust,
  statusResolver: scannerTrust,
  authorityContextResolver: scannerTrust,
  eligibilityEvaluator: eventEligibilityEvaluator,
  // Supply holderSignerResolver when accepting bound-holder tickets.
});

const scannerSdk = new MajikTicket({
  verifier: new MajikTicketVerifier(verificationService),
});
~~~

The same `AuthorityTrustService` implements the `TrustResolver`, `AuthoritySignerRosterResolver`, `TicketStatusResolver`, and `AuthorityContextResolver` contracts. It validates the exact ticket-pinned signer roster, issuer delegation, active/revoked status, and signed profile-context chain.

Parse a presented ticket and verify it:

~~~ts
const ticketBytes = await ticketInput.readBytes();
const document = await scannerSdk.parse(ticketBytes);

const result = await scannerSdk.verifier.verify(document, {
  verifierId: scannerId,
  profileContext: authenticatedScannerContext,
  // Supply only the fingerprint proven by the application's holder-authentication flow.
  holderPublicKeyFingerprint: authenticatedHolderFingerprint,
});

if (result.status !== "valid") {
  denyAdmission(result);
  return;
}

// Only continue to redemption after valid verification.
~~~

Verification results are discriminated:

| Result | Meaning | Admission decision |
|---|---|---|
| `valid` | Proofs, trust, status, validity and configured eligibility passed. | Continue to redemption if the event uses redemption. |
| `invalid` | Ticket structure or cryptographic proof failed. | Deny. |
| `untrusted` | Authority or signer trust could not be established. | Deny. |
| `revoked` | Authenticated status says the ticket is revoked. | Deny. |
| `expired` / `not-yet-valid` | Ticket is outside its signed validity window. | Deny. |
| `ineligible` | Event-specific eligibility failed. | Deny. |
| `indeterminate` | Required trust, status, context, holder or eligibility evidence is unavailable or stale. | Do not admit; restore current evidence first. |

Parsing or inspecting a document is not verification. A successful verification also does not check whether the ticket has already been redeemed.

## 17. Configure redemption separately

Redemption is the stateful operation that consumes one use. It requires a durable `RedemptionStore` and a configured `TicketRedemptionReceiptSigner`.

For a single-host Node deployment, MajikTicket provides a local file adapter:

~~~ts
import { FileRedemptionStore } from "@majikah/majik-ticket/node";

const redemptionStore = new FileRedemptionStore({
  filePath: "./data/event-redemptions.json",
});

await redemptionStore.initialize();
~~~

The store coordinates atomic writes using a same-host lock file. It is not a multi-host database, shared network filesystem guarantee, or global ledger for disconnected scanners.

Configure the redeemer with an application-provided receipt signer:

~~~ts
import {
  FinalizedTicket,
  MajikTicket,
  MajikTicketRedeemer,
  MajikTicketVerifier,
  type FinalizedTicketData,
  type TicketRedemptionReceiptSigner,
} from "@majikah/majik-ticket";

// This adapter is supplied by the application and must sign with an operator key.
// The key identity and algorithm list must match the key used by its sign() method.
const receiptSigner: TicketRedemptionReceiptSigner =
  await receiptSignerFactory.createForScanner(scannerReceiptKey);

const redeemer = new MajikTicketRedeemer({
  store: redemptionStore,
  receiptSigner,
});

const admittingSdk = new MajikTicket({
  verifier: new MajikTicketVerifier(verificationService),
  redeemer,
});
~~~

The receipt signer must be a separately controlled scanner/operator key, not an attendee key or a ticket issuer key used for unrelated purposes. The current public adapter barrel does not export a ready-made MajikKey redemption receipt signer; the application must supply an implementation of the public `TicketRedemptionReceiptSigner` port (or a future supported adapter).

Only redeem after the verification result has narrowed to `status === "valid"`:

~~~ts
const document = await admittingSdk.parse(ticketBytes);
const verification = await admittingSdk.verifier.verify(document, {
  verifierId: scannerId,
  profileContext: authenticatedScannerContext,
});

if (verification.status !== "valid") {
  denyAdmission(verification);
  return;
}

// Parsing returns the general document type. The redeemer deliberately accepts
// only FinalizedTicket, so reconstruct that required structural type after
// checking that verification succeeded. This constructor checks the proof
// bundle's presence; it does not replace cryptographic verification.
const finalizedTicket = new FinalizedTicket(
  document.toData() as FinalizedTicketData,
  admittingSdk.profiles,
);

// Persist this exact attempt before calling redeem. Reuse it after an uncertain
// response; do not create a different attempt until the first is resolved.
const attempt = await attemptStore.getOrCreate(finalizedTicket.ticketId, () =>
  admittingSdk.redeemer!.createAttempt(),
);

const redemption = await admittingSdk.redeemer!.redeem(
  finalizedTicket,
  verification,
  scannerId,
  attempt,
);

if (redemption.status !== "redeemed") {
  denyAdmission(redemption);
  return;
}

await attemptStore.markCommitted(finalizedTicket.ticketId, redemption.redemptionId);
confirmAdmission(redemption.receipt);
~~~

The exact redemption ID and timestamp are idempotency material. If the scanner times out after the store committed, retry with the same attempt. The store returns the original receipt for an exact retry and rejects reuse of the same ID with different request content.

For multiple scanners on different hosts, implement `RedemptionStore` with a shared transactional database/service or a deliberately partitioned allocation design. A set of disconnected local file ledgers cannot guarantee global single-use enforcement. If receipts are synchronized later, independently verify both the receipt signer and the binding to the original finalized ticket.

## 18. Schedule changes, cancellation and ticket replacement

MajikEvent should treat a published event schedule as an append-only sequence of revisions.

When a schedule changes:

1. Create the next schedule revision and link it to its exact predecessor.
2. Sign a new authority-context update using the event authority.
3. Publish the new signed context record and update the scanner trust bundle.
4. Preserve the original ticket's `scheduleRevisionAtIssue` and signed access claims.
5. Let the eligibility evaluator decide whether the old ticket remains valid under the new event state.
6. If the new schedule exceeds a ticket's signed expiry or changes its immutable entitlement, issue a replacement ticket and use MajikTicket's `supersedes` relationship when appropriate.

A schedule revision is not the same counter as `AuthorityContextReference.revision`. A schedule update does not mutate an already-issued ticket. A context update cannot extend the ticket's signed `expiresAt`.

Cancellation should be represented as an explicit signed authority-context update (`state: "cancelled"`) and may also require ticket revocation/status updates depending on the event's operational policy. Context cancellation, ticket revocation, expiry, and redemption are different states and should not be collapsed into one boolean.

## 19. Authority key rotation

An authority key rotation must preserve the EventId and AuthorityId while appending an authenticated key transition to the manifest chain.

Use MajikTicket's existing `createAuthorityKeyTransition()` flow:

- Provision the replacement MajikKey and its public signer descriptor.
- Construct the replacement authority identity with `createTicketAuthorityIdentity()`.
- Use the current authority key to authorize the transition in the next manifest.
- Require proof of possession from the new key.
- Set an explicit effective time and next manifest revision.
- Publish the new signed manifest and updated trust bundle.
- Preserve old manifests so historical tickets can resolve the roster and authority identity effective at their issuance time.

Do not reset the trust anchor to the new key just to avoid validating the transition chain. Do not reuse an AuthorityKeyId or signer identity for an unrelated key.

## 20. End-to-end event lifecycle

A complete integration should follow this order:

1. **Create event:** allocate the EventId and AuthorityId and create a dedicated event-owned MajikKey.
2. **Back up recovery:** present the generated recovery phrase once through a protected user flow and obtain the required backup confirmation.
3. **Persist safely:** persist ordinary event data and MajikKey encrypted JSON through the event repository. Never persist the mnemonic or dangerous JSON as event state.
4. **Enroll signers:** configure authority, issuer, staff and optional holder signer identities with distinct key IDs and public fingerprints.
5. **Publish authority trust:** create and sign the initial roster, manifest, status snapshot and event-context snapshot.
6. **Provision scanners:** distribute the trust anchor independently; provide authenticated bundles and separately retained checkpoints.
7. **Create ticket policy:** select the exact authenticated roster version/digest and required signing algorithms.
8. **Issue ticket:** build an event-entry@1 entitlement from trusted event/booking data and start the issuance coordinator.
9. **Collect required proofs:** obtain required staff and holder signatures; finalize only when the policy is satisfied.
10. **Deliver ticket:** serialize the finalized ticket and deliver its bytes through the application's attendee channel.
11. **Verify at admission:** parse the ticket, validate current authority trust, signer roster, status, validity, holder and event eligibility.
12. **Redeem:** atomically consume the use and persist the signed receipt.
13. **Confirm entry:** display admission success only after the redemption operation succeeds.
14. **Maintain state:** publish new status/context revisions and provision fresh trust data to scanners.

## 21. Testing requirements for the integration

MajikEvent should add tests that exercise its real adapter implementations against the public MajikTicket contracts. A minimal integration matrix:

| Area | Required cases |
|---|---|
| Key ownership | Every event has a unique key fingerprint; duplicate fingerprint assignment is rejected. |
| Key lifecycle | Locked key refuses signing; explicit unlock restores operation; no silent replacement key is created. |
| Recovery handling | Generated mnemonic appears only in creation output and never in persisted event/ticket/log/error data. |
| Signer setup | Authority and issuer are separate; wrong role, wrong key ID, wrong fingerprint and missing delegation fail. |
| Roster | Valid signature and digest; missing signer; stale roster; roster fork; old ticket with historical roster after rotation. |
| Authority chain | Invalid root pin; missing/invalid signature; broken previous digest; unapproved transition; rollback checkpoint. |
| Status | Active ticket; revoked ticket; missing status snapshot; stale status snapshot. |
| Context | Current, stale, missing, incomplete, forked and invalid context; event cancellation; future effective date. |
| Event claims | Wrong EventId; old schedule revision; invalid date/session; wrong gate; invalid attendance mode; wrong party size/seat claims. |
| Holder | Bearer ticket; correct bound fingerprint; wrong fingerprint; missing holder resolver; holder acceptance not collected. |
| Issuance | Mandatory authority/issuer proofs; each staff policy mode; missing staff proof; duplicate signer proof; failed finalization. |
| Redemption | Duplicate single-use ticket; limited-use exhaustion; exact retry; retry with altered request; store failure; multiple scanner coordination. |
| Dependency | MajikTicket package/build has no MajikEvent dependency, import, or generated reference. |

## 22. Security and production checklist

- [ ] Each event has one dedicated MajikKey account and a unique key fingerprint.
- [ ] Root trust anchors are provisioned out of band.
- [ ] Signer rosters, manifests, status records and context updates are signed and freshness-limited.
- [ ] Rollback checkpoints are stored independently from replaceable bundles.
- [ ] Issuer delegation is explicit and checked at ticket issuance time.
- [ ] Scanners obtain expected EventId, gate, date/session, and holder identity from authenticated application state.
- [ ] Stale or missing trust/status/context evidence never becomes a valid admission result.
- [ ] Event metadata and ticket display metadata are never used to establish admission rights.
- [ ] Online meeting secrets are delivered only after current authorization.
- [ ] Redemption is atomic within its declared coordination boundary.
- [ ] Exact redemption attempts are persisted and reused on retries.
- [ ] No private key, mnemonic, passphrase or dangerous JSON enters ticket data, event serialization, logs or telemetry.
- [ ] The supported MajikTicket/MajikKey versions are pinned and tested together.
- [ ] MajikTicket remains independent of MajikEvent.

## 23. Implementation order for MajikEvent

A practical order for the MajikEvent repository is:

1. Package foundation, public exports and shared identity usage.
2. Event aggregate and validated event value objects.
3. EventAuthority and explicit MajikKey source/lifecycle handling.
4. Schedule, session, venue and content domains.
5. Authority signer roster, manifests, status and context publishing.
6. MajikTicket adapter for the event authority and context resolvers.
7. Event-entry@1 mapper and ticket issuance service.
8. EventEligibilityEvaluator for the event's actual admission rules.
9. Scanner verification and redemption composition.
10. Persistence adapters, adversarial tests, compatibility tests, API docs and release.

Do not implement ticket issuance before authority trust and issuer delegation are modeled. Do not implement scanner admission before current status/context provisioning and the eligibility evaluator are tested. Do not claim offline/global redemption guarantees that the chosen store does not provide.

---

## 24. Key takeaway

MajikEvent should decide **what an event is and who is currently entitled to attend**. MajikTicket should turn that decision into a portable, signed ticket and provide the protocol-level tools to verify and redeem it. MajikKey should retain control of cryptographic identity and private-key operations.

Keep those responsibilities separate and the integration stays composable, testable, and independent of any one event-hosting platform.
