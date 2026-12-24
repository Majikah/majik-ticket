# API Reference

This document describes the supported public TypeScript surface exported by MajikTicket. The source declarations include JSDoc comments for editor help and generated API documentation.

- Protocol rules and exact serialized representation: [MJKTIX_SPEC.md](MJKTIX_SPEC.md)
- Installation and end-to-end organizer/scanner examples: [INSTALLATION_GUIDE.md](INSTALLATION_GUIDE.md)
- CLI commands: [CLI_README.md](CLI_README.md)
- Security assumptions: [SECURITY.md](SECURITY.md)

## Package imports

| Import | Purpose | Runtime |
| --- | --- | --- |
| @majikah/majik-ticket | Public orchestrator, domain types, protocols, services, ports, and supported adapters | Portable core plus exported adapters |
| @majikah/majik-ticket/node | File-backed redemption and Node HTTPS metadata transport | Node.js |
| @majikah/majik-ticket/cli | CLI creation, host-provider types, and command helpers | Node.js |
| @majikah/majik-ticket/cbor | Deterministic CBOR encoder and decoder | Portable |
| @majikah/majik-ticket/utils | Parsing, serialization, and inspection helpers | Portable |

The package requires Node.js 22.12.0 or newer for the Node.js package and CLI. The portable core can be composed in browser-capable runtimes, provided the application supplies suitable providers and storage.

~~~ts
import {
  MajikTicket,
  MajikTicketFactory,
  MajikTicketIssuer,
  MajikTicketIssuanceCoordinator,
  MajikTicketVerificationService,
  MajikTicketVerifier,
  MajikTicketRedeemer,
  MajikKeySigningProvider,
  AuthorityTrustService,
} from "@majikah/majik-ticket";

import { FileRedemptionStore } from "@majikah/majik-ticket/node";
~~~

## Main orchestrator

### MajikTicket

The protocol-aware entry point. It creates validated drafts, provides profile shortcuts, and dispatches parsing and serialization to the exact registered protocol/container handler. It does not silently retry another protocol after a parse failure.

**Constructor options — MajikTicketOptions**

| Property | Type | Required | Effect |
| --- | --- | ---: | --- |
| protocols | TicketProtocolHandler[] | No | Exact protocol handlers registered on this instance. Defaults to MJKTIX V1. |
| profiles | TicketProfileRegistry | No | Profile validators used when creating and parsing documents. |
| factory | MajikTicketFactory | No | A preconfigured draft factory. |
| factoryOptions | MajikTicketFactoryOptions | No | Clock, ID provider, and profile registry used to create the default factory. |
| issuer | MajikTicketIssuer | No | Issuance service. Without an implementation, issuance methods fail explicitly. |
| verifier | MajikTicketVerifier | No | Verification service. Without an implementation, verification fails explicitly. |
| redeemer | MajikTicketRedeemer | No | Stateful redemption service backed by an application-supplied store. |

**Static values**

| Member | Value | Meaning |
| --- | --- | --- |
| format | MJKTIX | Ticket document format identifier. |
| currentProtocolVersion | 1 | Current implemented protocol version. |

**Draft creation methods**

| Method | Input | Returns | Use |
| --- | --- | --- | --- |
| createDraft(input) | TicketDraftInput | MajikTicketDraft | Create a draft when the caller wants to provide the full profile descriptor. |
| createEventDraft(input) | TicketProfileDraftInput for event-entry | MajikTicketDraft | Create a generic event-entry draft. |
| createQueueDraft(input) | TicketProfileDraftInput for queue | MajikTicketDraft | Create a queue draft. |
| createBoardingPassDraft(input) | TicketProfileDraftInput for boarding | MajikTicketDraft | Create a boarding-pass draft. |
| createReservationDraft(input) | TicketProfileDraftInput for reservation | MajikTicketDraft | Create a reservation draft. |
| createClaimDraft(input) | TicketProfileDraftInput for claim | MajikTicketDraft | Create a claim draft. |
| createAccessPassDraft(input) | TicketProfileDraftInput for access-pass | MajikTicketDraft | Create a facility/zone access draft. |
| createInPersonEventDraft(input) | EventAttendanceDraftInput | MajikTicketDraft | Create event-entry claims with signed attendanceMode set to in-person. |
| createOnlineEventDraft(input) | EventAttendanceDraftInput | MajikTicketDraft | Create event-entry claims with signed attendanceMode set to online. |
| createHybridEventDraft(input) | EventAttendanceDraftInput | MajikTicketDraft | Create event-entry claims with signed attendanceMode set to hybrid. |

**Issue shortcuts**

The issue helpers have the same profile-specific inputs as their corresponding draft helpers and return a PendingTicket. They begin issuance; they do not automatically complete additional staff or holder proofs or finalize the document.

- issueEvent, issueQueue
- issueBoardingPass, issueReservation
- issueClaim, issueAccessPass
- issueInPersonEvent, issueOnlineEvent, issueHybridEvent

**Protocol and document methods**

| Method | Returns | Meaning |
| --- | --- | --- |
| detectProtocol(input) | TicketProtocolDescriptor | Identify the declared format, protocol version, and container version without trying fallback parsers. |
| parse(bytes) | Promise<MajikTicketDocument> | Parse binary ticket bytes. Parsing does not authenticate the ticket. |
| parseJSON(value) | MajikTicketDocument | Parse an already decoded JSON-compatible value. |
| parseJSONText(text) | MajikTicketDocument | Parse strict JSON text, rejecting duplicate object keys and unsupported values. |
| serializeJSON(document) | unknown | Create a JSON-compatible inspection representation. This is not the canonical ticket file. |
| serialize(document) | Promise<Uint8Array> | Serialize using the registered protocol and container handler. |

## Draft and document classes

### MajikTicketDraft

A validated, unsigned issuance request. It has a ticket ID and creation timestamp but no proof bundle. It is not a finalized or verified ticket.

- create(snapshot, profiles?) — build a validated draft snapshot.
- toSnapshot() — return the normalized immutable issuance snapshot.
- Read-only getters expose ticketId, createdAt, authorityId, issuerId, profile, profileData, validity, usage, signingPolicy, holderPolicy, extensions, metadata, transferPolicy, authorityContext, and supersedes.

### MajikTicketDocument

An immutable parsed document. Its trustState is always unverified at the document-model layer.

- constructor(data, expectedProfileId?, profiles?, requireProofs?) — validate and freeze the document data.
- toData() — return a logical data view with metadata byte arrays detached.
- withMetadata(metadata) — return a new document with replaced display metadata, preserving signed claims and proofs.
- metadata — returns a detached metadata snapshot.
- Other getters expose the format, protocolVersion, ticketId, authorityId, issuerId, profile, profileData, validity, usage, signingPolicy, holderPolicy, extensions, proofs, transferPolicy, authorityContext, and supersedes.

### FinalizedTicket and profile projections

FinalizedTicket is a structurally finalized ticket whose proof bundle is required. Its structure is not itself proof of authenticity; pass it to the verifier.

Built-in profile projections:

- EventTicket — adds eventId and scheduleRevisionAtIssue.
- QueueTicket
- BoardingPass
- ReservationTicket
- ClaimTicket
- AccessPass

projectTicketProfile(document, profiles?) converts a common parsed document to the matching built-in profile subclass where one is registered.

## Issuance services

### MajikTicketFactory

Creates validated immutable drafts and assigns a UUIDv4 ticket ID and creation time.

- constructor(options?) — accepts an IdentifierProvider, ClockProvider, and TicketProfileRegistry.
- createDraft(input) — validates the profile claims and creates a draft snapshot.

### MajikTicketIssuer and TicketIssuerPort

The public issuer façade delegates to an application-configured TicketIssuerPort.

| Method | Input | Output |
| --- | --- | --- |
| issue(draft) | MajikTicketDraft | Promise<PendingTicket> |
| collectSignature(pending, signerId) | PendingTicket, SignerId | Promise<PendingTicket> |
| finalize(pending) | PendingTicket | Promise<FinalizedTicket> |
| exportPending(pending) | PendingTicket | TicketIssuanceSession |
| restorePending(session) | Serialized session data | Promise<PendingTicket> |

The built-in MajikTicketIssuanceCoordinator implements the multi-party V1 workflow. Its required options are signerProvider, authorityProvider, trustResolver, and rosterResolver. Optional dependencies are holderSignerResolver, clock, profiles, and snapshotFactory.

The coordinator:
1. Resolves authority, issuer, staff, and holder identities against authenticated authority data. Every signer-trust request carries the exact roster version/digest selected by the ticket and the frozen ticket issuance timestamp; role and principal are passed explicitly, and issuer resolution requires the `ticket.issue` scope.
2. Collects mandatory issuer and authority proofs.
3. Collects any policy-required staff or holder proofs.
4. Rechecks authorization and proof validity at finalization.
5. Seals the signature envelope and obtains the authority finalization attestation.

Pending handles are process-local. Use exportPending and restorePending only with the documented session safety model. A session is public proof evidence, not private key storage; it still needs one authoritative location and ticket-ID uniqueness enforcement.

## Verification services

### MajikTicketVerificationService

The concrete offline-capable MJKTIX V1 verifier. It does not fetch remote data. All trust inputs are supplied through resolvers.

Required constructor options:

| Property | Contract |
| --- | --- |
| trustResolver | Resolves the authority and every delegated signer from independently trusted data. |
| rosterResolver | Returns the exact authenticated signer roster pinned by the ticket. |
| statusResolver | Resolves current authenticated active/revoked status for the ticket. |

Optional constructor options:

| Property | Effect |
| --- | --- |
| holderSignerResolver | Resolves a bound holder identity independently of authority/staff trust. |
| authorityContextResolver | Resolves signed profile-context updates. |
| eligibilityEvaluator | Evaluates application-specific event, gate, route, resource, or caller context. |
| clock | Supplies trusted verification time. |
| profiles | Supplies the profile registry used for validation and canonical digest calculation. |
| clockSkewToleranceMs | Allowed clock difference; defaults to zero and cannot exceed five minutes. |

verify(ticket, context?) returns TicketVerificationResult. A result is one of:

- valid — proof, trust, status, validity, and configured eligibility checks passed.
- invalid, ineligible, expired, not-yet-valid, revoked, untrusted, or policy-incomplete — a definitive rejection.
- indeterminate — required trust, status, holder, context, or eligibility evidence could not be established.

Never treat indeterminate as valid. When profileContext is supplied, or the ticket references authority context, an eligibility evaluator must be configured or verification returns indeterminate.

### MajikTicketVerifier

A public façade over a TicketVerifierPort. Construct it with MajikTicketVerificationService or another compatible implementation.

## Redemption services

### MajikTicketRedeemer

A stateful service that requires a durable RedemptionStore and TicketRedemptionReceiptSigner.

- createAttempt() — create the stable redemption ID and timestamp for one logical operation.
- redeem(ticket, verification, verifierId, attempt?) — consume one use only when the verification result is valid and bound to this exact ticket payload.

Persist the exact attempt and reuse it after an uncertain response. The store resolves an existing ID before checking current time so exact retries can return the original commit and receipt.

### FileRedemptionStore

Import from @majikah/majik-ticket/node. It provides same-host atomic file-backed redemption and signed receipt persistence. It is not a cross-device global coordination service.

Important methods include initialize, consume, exportReceipt, listReceipts, getReceipt, importReceipt, exportSnapshot, getCheckpoint, restoreSnapshot, and recoverStaleLock. See the JSDoc on FileRedemptionStoreOptions and FileRedemptionStoreImportOptions for storage and import contracts.

### Redemption receipt services

MajikTicketRedemptionReceiptVerifier checks a receipt against an injected trusted signer resolver and clock. `reconcileRedemptionReceipts` validates signed receipts, collapses exact duplicates and reports conflicting redemption IDs, ordinals, ticket digests, usage policies, or validity snapshots. `RedemptionSyncService` exchanges bounded receipt batches through an injected transport and independently verifies each receipt and its binding to the originating ticket before import. The transport must authenticate and authorize its peer. Synchronization reconciles committed histories; it does not provide a globally atomic redemption transaction or guarantee uniqueness across disconnected scanners.

## Authority and signer trust

### AuthorityTrustService

A local validator that implements TrustResolver, AuthoritySignerRosterResolver, TicketStatusResolver, and AuthorityContextResolver.

Constructor inputs:

- anchor — root trust anchor provisioned out of band.
- bundle — portable signed authority trust bundle.
- signatureVerifier — public-key verifier for authority records.
- checkpoint — optional constructor field but recommended in production, stored independently to detect rollback.
- clock — trusted time provider.

verifyBundle() authenticates the root pin, manifest transitions, signed status/context chains, freshness, and checkpoint. Only an authenticated result should be used as current trust.

### MajikKeySigningProvider

Adapter backed by Majik Key handles. It implements SignerProvider, TicketAuthorityProvider, and HolderSignerResolver. Each configured signer has a unique signer ID, authority key ID, role, MajikKey handle, and optional algorithm/principal/scope constraints. The provider uses the Majik Key handle and Majik Signature; applications should not read or pass raw private-key bytes.

### Authority record adapters

- MajikKeyAuthorityRecordCrypto signs and verifies authority-control records using an authority MajikKey handle.
- MajikSignatureAuthorityRecordVerifier verifies authority records using trusted public signer descriptors; it does not need an authority private key.

## Core types

### Draft input types

TicketDraftInput is the full draft input. It contains:

| Field | Type | Required | Effect |
| --- | --- | ---: | --- |
| authorityId | AuthorityId | Yes | Identifies the authority that controls the ticket. |
| issuerId | IssuerId | Yes | Identifies the delegated issuer. |
| profile | TicketProfileDescriptor | Yes | Selects a versioned entitlement model. |
| profileData | TicketProfileDataFor | Yes | Holds the profile-specific signed claims. |
| validity | TicketValidityRequest | Yes | Supplies absolute expiry and optional not-before time. |
| usage | TicketUsagePolicy | Yes | Sets single, limited, or unlimited use. |
| signingPolicy | TicketSigningPolicy | Yes | Defines signer identities, algorithms, roster, and staff rules. |
| holderPolicy | TicketHolderPolicy | No | Defaults to bearer with no acceptance proof. |
| extensions | TicketExtension[] | No | Adds namespaced signed application data. |
| metadata | TicketMetadata | No | Adds unsigned presentation information. |
| transferPolicy | TicketTransferPolicy | No | Defaults to non-transferable. |
| authorityContext | AuthorityContextReference | No | Pins a separately signed context revision. |
| supersedes | TicketSupersessionReference | No | Links a replacement to the previous ticket. |

TicketProfileDraftInput omits profile because built-in helpers supply it. EventAttendanceDraftInput also omits attendanceMode because the in-person, online, and hybrid helpers supply that value.

### Signing policy

TicketSigningPolicy requires authoritySignerId, issuerSignerId, authorityKeyId, issuerKeyId, requiredAlgorithms, and a roster reference containing version and digest.

Staff policy options:

| Mode | Required fields | Effect |
| --- | --- | --- |
| none | mode | No staff co-signature is required. |
| explicit | requiredSignerIds | Every listed signer must sign. |
| all-of | groupId, rosterVersion | Every staff signer in the authenticated group must sign. |
| threshold | groupId, rosterVersion, requiredCount | The required number of authorized signers from the group must sign. |

The authority and issuer signatures remain mandatory for every mode.

### Holder policy

| Mode | Required fields | Effect |
| --- | --- | --- |
| bearer | acceptance: none | Possession of the ticket is sufficient for holder binding; copies remain possible. |
| bound | holderRef, publicKeyFingerprint, acceptance | Binds the ticket to one holder public-key identity. Acceptance may be optional or required. |

The issuer workflow must be able to resolve and use the bound holder's signer when a holder proof is required. During verification, the application must authenticate the presenter and provide the matching public-key fingerprint.

### Validity and usage

| Type | Options | Meaning |
| --- | --- | --- |
| TicketValidityRequest | notBefore?, expiresAt | Absolute validity window. Expiry is required and cannot be extended by context updates. |
| TicketUsagePolicy | single | One redemption for the ticket. |
| TicketUsagePolicy | limited with maxRedemptions | A fixed total number of redemptions. |
| TicketUsagePolicy | unlimited | No protocol-level use count limit; store and application controls still apply. |

A profile evaluator must check the event/session/date access claims. TicketUsagePolicy is the overall redemption allowance and does not by itself enforce which date or session a person may enter.

### Built-in profiles

| Profile | Required profile data | Optional data |
| --- | --- | --- |
| event-entry | eventId, scheduleRevisionAtIssue | admissionClass, section, gateId; entitlement shape includes attendanceMode, access, partySize, seatAssignments, and inclusions. |
| queue | queueId, serviceId | claimNumber, priorityClass |
| boarding | carrierId, journeyId, origin, destination, departureAt | seat, boardingGroup |
| reservation | resourceId, startsAt, endsAt | locationRef, capacityRef |
| claim | itemRef, collectionLocation, claimWindow | — |
| access-pass | facilityId, zoneIds, accessWindow | — |

Event access is either a date allowlist with an IANA time zone or a list of stable session IDs. The detailed field constraints and canonical encodings are defined in [MJKTIX_SPEC.md](MJKTIX_SPEC.md).

### Event metadata

EventMetadata is unsigned display data. Common fields include name, startsAt, endsAt, timeZone, color, price, venue, image, displayReference, websiteUrl, metadataRefreshUrl, description, and organizer.

Use signed profileData for admission claims such as event ID, attendance mode, date/session access, party size, and seat assignments. A display reference is not a signed entitlement.

## Other public modules

- TicketProfileRegistry and createDefaultTicketProfileRegistry register and validate versioned ticket profile handlers.
- TicketProtocolRegistry, TicketProtocolDispatcher, TicketProtocolHandler, and TicketProtocolDescriptor select one exact protocol/container implementation.
- Deterministic CBOR helpers are exported from @majikah/majik-ticket/cbor.
- Parsing, serialization, and inspection helpers are exported from @majikah/majik-ticket/utils.
- Identity helpers include parseEventId, parseTicketId, parseRedemptionId, parseAuthorityId, parseIssuerId, parseSignerId, parseAuthorityKeyId, and parseVerifierId.
- Error classes and MAJIK_TICKET_ERROR codes provide typed failure reporting.

## Compatibility and protocol version

The current implemented format is MJKTIX V1. Its canonical wire representation, digest scopes, proof rules, parser limits, and conformance requirements are defined by [MJKTIX_SPEC.md](MJKTIX_SPEC.md). Do not assume an unimplemented future protocol version is accepted by the current dispatcher.
