# MajikTicket API Reference — V1 Issuance, Verification, Redemption, and Phase 6 Authority Trust

**Status:** The package implements MJKTIX V1 parsing/serialization, multi-party issuance, consumer verification, durable local redemption, and the Phase 6 authority-trust lifecycle (PRs #5–#26). Phase 7 security regression coverage was merged in PRs #27–#28, the initial SDK-backed CLI workflows in PR #30, and the explicit metadata-refresh service plus Node-only pinned HTTPS GET provider in PR #31. The consolidated Phase 7 work on this branch adds JSON-safe resumable issuance sessions with trust re-resolution and record re-verification, operational CLI `issue`/`cosign`/`finalize`, local ledger diagnostics/export, and structural (explicitly unverified) authority-bundle inspection. Remaining gates include live-network/DNS-rebinding tests, production provider configuration, trust import/checkpoint policy, broader fuzzing, and release validation.

## Public entry point

Import `MajikTicket` from `majik-ticket`. Import the Node.js file adapter from `majik-ticket/node`; Node-only storage is intentionally excluded from the browser-safe root entry. The orchestrator parses the declared format / protocol / container version through one exact handler and never retries another version after failure.

```ts
import {
  MajikTicket,
  MajikTicketVerifier,
  MajikTicketVerificationService,
} from "majik-ticket";

const implementation = new MajikTicketVerificationService({
  trustResolver,                // provisioned independently of ticket bytes
  rosterResolver,               // authenticates the pinned authority roster
  statusResolver,               // reads authenticated local status / revocation data
  holderSignerResolver,         // needed for bound-holder acceptance proofs
  authorityContextResolver,     // needed when ticket pins mutable authority context
  eligibilityEvaluator,         // needed for profile / gate / venue constraints
  clock,                        // use a protected local clock in production
  clockSkewToleranceMs: 30_000, // optional; hard maximum is five minutes
});

const sdk = new MajikTicket({
  verifier: new MajikTicketVerifier(implementation),
});

const ticket = sdk.parse(ticketBytes); // parsing leaves the document unverified
const result = await sdk.verifier.verify(ticket, {
  profileContext: { gateId: "main-gate" },
  // Required for a bound-holder ticket. This must come from an authenticated
  // presenter identity, not from an untrusted ticket or request field.
  holderPublicKeyFingerprint: presenterFingerprint,
});

if (result.status === "valid") {
  // Authentic and eligible at the verification instant; not yet redeemed.
}
```

`MajikTicketVerifier` remains a small `TicketVerifierPort` façade. When no implementation is supplied it rejects with `OperationNotImplementedError`; it never fabricates a result. `MajikTicketVerificationService` is the concrete MJKTIX V1 implementation.

## Quick profile creation and issuance

The `MajikTicket` root façade includes flat helpers for the six built-in ticket profiles. Each helper accepts `TicketProfileDraftInput<P, TMetadata>`, which omits the profile descriptor; the façade supplies the registered built-in ID and version `1`. The existing generic `createDraft()` remains available for custom profiles and for callers who want to supply a descriptor directly.

| Profile | Draft helper | Issuance helper |
| --- | --- | --- |
| Event entry | `createEventDraft(input)` | `issueEvent(input)` |
| Queue | `createQueueDraft(input)` | `issueQueue(input)` |
| Boarding pass | `createBoardingPassDraft(input)` | `issueBoardingPass(input)` |
| Reservation | `createReservationDraft(input)` | `issueReservation(input)` |
| Claim | `createClaimDraft(input)` | `issueClaim(input)` |
| Access pass | `createAccessPassDraft(input)` | `issueAccessPass(input)` |

For event-entry tickets with complete entitlements, use `EventAttendanceDraftInput<TMetadata>`. It omits `attendanceMode`; the attendance-specific helper injects the corresponding signed value:

| Attendance | Draft helper | Issuance helper |
| --- | --- | --- |
| In-person | `createInPersonEventDraft(input)` | `issueInPersonEvent(input)` |
| Online | `createOnlineEventDraft(input)` | `issueOnlineEvent(input)` |
| Hybrid | `createHybridEventDraft(input)` | `issueHybridEvent(input)` |

Example:

```ts
const draft = sdk.createOnlineEventDraft({
  authorityId,
  issuerId,
  validity: { expiresAt: "2027-04-02T23:59:59.999Z" },
  usage: { mode: "single" },
  signingPolicy,
  profileData: {
    eventId,
    scheduleRevisionAtIssue: 1,
    access: {
      mode: "dates",
      timeZone: "Asia/Manila",
      dates: ["2027-04-01"],
    },
    partySize: 2,
  },
});

// The helper begins issuance and returns PendingTicket.
const pending = await sdk.issueQueue({
  authorityId,
  issuerId,
  validity: { expiresAt: "2027-04-02T23:59:59.999Z" },
  usage: { mode: "single" },
  signingPolicy,
  profileData: { queueId, serviceId },
});

// The caller still controls the remaining issuance lifecycle.
const finalized = await sdk.issuer.finalize(pending);
```

Every draft helper uses the orchestrator's configured factory and profile registry. Every issuance helper delegates to `sdk.issuer.issue()` and returns `Promise<PendingTicket>`; it does not collect additional signatures, finalize, serialize, verify, or redeem. An unconfigured issuer continues to fail through the existing `OperationNotImplementedError` path.

Attendance mode is a signed claim, independent of the unsigned `metadata.venue` field. The helpers do not infer attendance from venue metadata or add meeting credentials. MajikEvent remains responsible for event categories, scheduling, seat inventory, catalogue, order/payment settlement, and online join authorization.

## Verification pipeline

The Phase 4 service performs these checks without performing network I/O itself:

1. Require the supported `MJKTIX` V1 document and a finalized proof bundle.
2. Rebuild the normative canonical V1 payload and its SHA3-512 `MajikHash` digest.
3. Validate proof structure, exact role / purpose / signer bindings, required algorithm set, and holder policy.
4. Validate the Majik Signature V2 envelope seal and issuer-authenticated envelope-policy integrity.
5. Resolve the authority from independently provisioned trust and obtain the exact authenticated roster version / digest pinned by the ticket.
6. Resolve each authority, issuer, staff, and (when present) holder signer descriptor; verify every signature record with Majik Signature against the exact expected public-key set.
7. Rebuild and cryptographically verify the separate authority finalization attestation over the canonical ticket context and exact sealed envelope.
8. Enforce signed issuance / not-before / expiry times using the injected clock and bounded skew tolerance.
9. Require current authenticated status / revocation evidence. Missing or stale status is `indeterminate`, never implicitly active.
10. Resolve pinned authority-context revisions and run caller / profile eligibility checks when the ticket requires them.

The finalization-attestation and signer-purpose transcript builders are shared with issuance so the signer and verifier use one canonical implementation for each transcript.

## Required infrastructure ports

- `TrustResolver`: returns authority and signer identities from independent local trust. It must never trust a key merely because the ticket contains it.
- `AuthoritySignerRosterResolver`: returns `authenticated` only after the host has validated the authority's roster signature and key-transition chain against its trust anchor. MajikTicket recomputes the normalized roster digest and checks the ticket-pinned version.
- `TicketStatusResolver`: returns `active` or `revoked` only after the host has authenticated the status evidence using independently provisioned authority trust. `missing`, `stale`, and `invalid` remain explicit outcomes.
- `HolderSignerResolver`: resolves the holder's public identity separately from authority staff / issuer trust. A bound-holder presentation also requires an authenticated `holderPublicKeyFingerprint` in the verification context.
- `AuthorityContextResolver`: authenticates the append-only authority-context revision chain and reports `current`, `stale`, `missing`, `incomplete`, `forked`, or `invalid`. A `current` result is a host trust assertion; the SDK also checks the ticket reference, revision, digest (when the exact revision is pinned), and effective timestamp.
- `TicketEligibilityEvaluator`: evaluates profile-specific or caller-supplied context such as event status, gate, venue, route, queue, or resource constraints. A required evaluation with no configured evaluator is `indeterminate`.

For `event-entry`, `profileData.eventId` is part of the signed payload, but the generic SDK does not know which event a scanner is serving. The host must obtain the target event ID from its trusted scanner/session configuration, pass it through `profileContext`, and have the evaluator compare it with the signed ticket event ID. A mismatch must be denied; do not derive the target event from the presented ticket itself. A bound-holder ticket similarly requires a fingerprint obtained from an authenticated presenter identity. This binds to the holder key, not to a physical device; bearer tickets remain copyable, and cross-device replay prevention requires a shared/coordinated redemption store.
- `ClockProvider`: supplies verification time. `clockSkewToleranceMs` defaults to zero and is capped at 300,000 ms. Verification time always comes from the injected ClockProvider (or the default system clock). Tests should inject a fixed clock rather than passing a caller-controlled timestamp.

The core verifier performs no fetch, HTTP, synchronization, or database operation. A deployment can remain offline only if all resolver implementations use local material. The SDK cannot prove that the host actually authenticated a resolver result; that is the integration's security contract.

## Verification results

`TicketVerificationResult` is a discriminated union:

- `valid`: the supported proof bundle is cryptographically valid and current required status / context / eligibility checks succeeded. It does **not** prove the ticket has an unused redemption allowance.
- `invalid`: malformed or cryptographically inconsistent proofs, invalid context, or a forked authority-context chain.
- `ineligible`: the presented holder or caller context does not satisfy the signed / application policy.
- `expired` / `not-yet-valid`: signed business-time boundaries are not currently satisfied.
- `revoked`: current authenticated status evidence says the ticket has been revoked.
- `untrusted`: authority or signer identity cannot be trusted under the provisioned local trust policy.
- `policy-incomplete`: required signer roles or authorization requirements are not satisfied.
- `indeterminate`: current trust, status, authority context, holder identity, or profile eligibility cannot be established from available local evidence.

Every failure is non-eligible. A verifier must not convert `indeterminate` into a pass. The redeemer remains a separate operation that consumes a valid result and delegates atomic usage accounting to a `RedemptionStore`.

## Authority trust lifecycle and synchronization (Phase 6)

The public entry point exports:

- `AuthorityTrustService`: implements the trust, signer-roster, ticket-status, and authority-context resolver contracts using an independently provisioned `AuthorityTrustAnchor`, a portable `AuthorityTrustBundle`, a Majik Signature public verifier, an injected clock, and an optional external manifest checkpoint.
- `MajikKeyAuthorityRecordCrypto`: signs authority manifests, key transitions, status snapshots, and context updates using a configured Majik Key handle. `createTicketAuthorityIdentity()` derives the public X25519 authority identity; it does not export private material.
- `MajikSignatureAuthorityRecordVerifier`: verifies those records using public signer descriptors only; scanners do not need the authority private key.
- `signAuthorityManifest()`, `createAuthorityKeyTransition()`, `signTicketStatusUpdate()`, and `signAuthorityContextUpdate()`: helpers for creating purpose-separated signed records.
- `serializeAuthorityTrustBundle()` / `parseAuthorityTrustBundle()`: deterministic-CBOR portable trust-bundle encoding. The root trust anchor and monotonic checkpoint are provisioned separately.
- `RedemptionSyncService`: conflict-aware receipt synchronization over an application-provided `RedemptionSyncTransport`. The transport must authenticate peers, protect the channel, authorize requested authorities, and implement bounded paging.

Issuer proofs require the authority-signed `ticket.issue` delegation in the exact manifest/roster revision pinned by the ticket and evaluate that grant at the signed `issuedAt`. Root-key compromise requires out-of-band re-provisioning; a new manifest signed by the compromised key is not a recovery mechanism.

## Explicit metadata refresh

The `metadataRefreshUrl` field is an unsigned display-metadata hint. It is not trusted because it appears in a presented ticket. The SDK exports `MajikTicketMetadataRefreshService` for an explicit caller-invoked refresh. It is not called during parsing, serialization, verification, or redemption.

The service uses `AuthorityTrustService.isMetadataOriginTrustedForAuthority(authorityId, url)` and a host-supplied single-hop transport. The authority ID always comes from the parsed ticket document, so a different authority's otherwise-valid trust bundle cannot authorize this refresh. For Node.js, use the bundled transport rather than writing a general-purpose `fetch()` wrapper:

```ts
import { AuthorityTrustService, MajikTicketMetadataRefreshService } from "majik-ticket";
import { NodeMetadataRefreshProvider } from "majik-ticket/node";

// authorityTrustService must use an independently provisioned root trust anchor.
const refreshService = new MajikTicketMetadataRefreshService({
  trustResolver: authorityTrustService,
  provider: new NodeMetadataRefreshProvider(),
  timeoutMs: 5_000,
  maxResponseBytes: 25 * 1024 * 1024,
  maxRedirects: 3,
});

const result = await refreshService.refresh(ticket);
if (result.status === "updated") {
  ticket = result.document; // new immutable display snapshot
} else {
  // Original document instance and cached metadata remain unchanged.
  console.info("Metadata refresh skipped:", result.reason);
}
```

`NodeMetadataRefreshProvider` has no configurable method, header, agent, proxy, credential, or redirect-following input. It always issues a bodyless GET over direct HTTPS port 443, with TLS certificate/hostname validation and a DNS-pinned socket. The transport checks every DNS answer and rejects the whole hostname if any answer is non-public; it pins the selected public address through the socket lookup callback and checks the actual peer address after TLS. It sends only fixed JSON/identity headers, refuses response compression, and streams no more than **25 MiB** (25 × 1024 × 1024 bytes). A caller may choose a smaller bound but cannot raise this ceiling. The refresh service parses the response with a request-scoped strict-JSON input limit matching the configured response ceiling (up to 25 MiB); the general V1 ticket-JSON parser keeps its existing 4 MiB default. This is an HTTP/JSON transport allowance, not a change to the MJKTIX V1 metadata format: canonical encoded outer metadata remains limited to 64 KiB, and `withMetadata()` rejects replacement metadata that exceeds that existing V1 limit. Large images and other assets should remain URL references. The provider returns redirects without following them; the SDK rechecks the destination against the ticket authority before the next request.

A custom `MetadataRefreshProvider` for another runtime is trusted application code, not a sandbox. The service passes a frozen request object whose method is the literal `GET`, captures the provider function at construction, and limits its response, but a deliberately unsafe custom provider could disregard the interface. Implement the same DNS/IP pinning, peer validation, no-proxy, GET-only, redirect, timeout, and streaming rules before using a custom provider with untrusted ticket data.

The metadata host must be dedicated to safe, read-only JSON metadata. The manifest allowlist is origin-scoped, not path-scoped: an authority must not allowlist a general-purpose origin that also exposes administrative or state-changing GET endpoints. Query strings are rejected to avoid query-controlled behavior or secrets in URLs. A custom provider is part of the trusted computing base; the service cannot make intentionally malicious host code safe.

The service requires HTTPS on port 443, rejects credentials, fragments, and query strings, bounds URLs and redirect locations, checks each hop origin independently, accepts only successful JSON responses, parses strict JSON including duplicate-key rejection, rejects response keys that collide with ticket identity/claims/proof/eligibility/revocation/redemption fields, and validates replacement metadata through `MajikTicketDocument.withMetadata()`. The original `metadataRefreshUrl` is preserved and cannot be silently replaced by the response. On untrusted origins, invalid redirects, loops, timeout, cancellation, invalid content type/UTF-8/JSON/schema, provider failure, or response-limit failure, it returns status `unchanged` with the exact original document instance.

A successful refresh returns status `updated` with the new immutable profile-projected document, source URL, resolved URL, and redirect count. The document retains the same ticket ID, signed claims, validity, usage policy, signer policy, proofs, and authority context; only unsigned display metadata changes. Refresh metadata must never decide validity, expiry, signer authorization, revocation, eligibility, or redemption.

## Stateful redemption

Verification is stateless and does not establish unused redemption allowance. Configure a `MajikTicketRedeemer` with a `RedemptionStore` and a required local `TicketRedemptionReceiptSigner`, then use only a `valid` result for the exact ticket:

```ts
import { MajikTicketRedeemer, MajikKeyRedemptionReceiptSigner } from "majik-ticket";
import { FileRedemptionStore } from "majik-ticket/node";

// Configure receiptSigner with a locally unlocked MajikKey and its public identity.
const store = new FileRedemptionStore({ filePath: "./data/redemptions.ledger" });
const redeemer = new MajikTicketRedeemer({ store, receiptSigner });
```

The `./node` entry is Node.js-only and is deliberately excluded from the browser-safe root package entry. Other runtimes can provide their own transactional `RedemptionStore`.

```ts
const attempt = redeemer.createAttempt();
// Persist this exact attempt before redeeming when a retry may be necessary.
const result = await redeemer.redeem(ticket, verification, verifierId, attempt);

if (result.status === "redeemed") {
  // ordinal is allocated by the store; replayed is true for an exact retry.
}
```

The redeemer recomputes the canonical V1 SHA3-512 payload digest and compares it with the digest carried by the successful verification result. A matching ticket ID alone is insufficient. It validates the attempt ID and timestamp format, then passes the stable `redeemedAt` together with a fresh `checkedAt` to the store. The store must first resolve an existing redemption ID and compare stable request fields (excluding `checkedAt`); an exact retry returns its original result before any current-time checks. For a new ID, the store atomically validates `issuedAt <= redeemedAt <= checkedAt < expiresAt` and, when present, `notBefore <= redeemedAt` and `notBefore <= checkedAt`. This delegates the exclusive expiry boundary to the store while allowing exact retries after expiry or a local clock adjustment.

The store request binds `authorityId`, `ticketId`, canonical `ticketDigest`, stable `redemptionId`, verifier identity, signed usage policy, exact validity snapshot, and attempt timestamp. A store must atomically allocate a one-based ordinal and enforce the usage allowance. Reusing the exact persisted attempt is idempotent and returns the original ordinal with `replayed: true`; the per-call `checkedAt` changes and is excluded from the attempt identity. Reusing its ID with different stable request content returns `conflict` and `REDEMPTION_ID_CONFLICT`. A different attempt that cannot consume another use returns `duplicate` or `exhausted`.

For custom profile types, construct the redeemer with the same `TicketProfileRegistry` used by the verifier. The Node.js package entry provides the durable `FileRedemptionStore`; the root package provides the Majik Key-backed receipt signer. Other runtimes may provide their own transactional `RedemptionStore`. All guarantees are limited to the configured store's documented coordination boundary.

## Event-entry entitlements

The built-in `event-entry` profile uses descriptor version `1`. It accepts the original basic event claims and can also carry a complete signed admission entitlement: attendance mode, an explicit date/session access allowlist, party size, optional seat assignments, and item inclusions. The entitlement fields are treated as one group: when any are supplied, attendance mode, access, and party size are all required.

```ts
import type { EventTicketEntitlementProfileData } from "majik-ticket";

const profileData: EventTicketEntitlementProfileData = {
  eventId,
  scheduleRevisionAtIssue: 4,
  attendanceMode: "hybrid",
  access: {
    mode: "dates",
    timeZone: "Asia/Manila",
    dates: ["2027-04-01", "2027-04-02"],
  },
  partySize: 3, // primary attendee plus two guests
  seatAssignments: ["B-01", "B-02", "B-03"],
  inclusions: [
    {
      inclusionId: "welcome-pack",
      itemRef: "catalog:welcome-pack",
      quantity: 3,
      source: { mode: "giveaway", campaignRef: "sponsor-campaign" },
      redemption: { mode: "once" },
    },
    {
      inclusionId: "workshop-kit",
      itemRef: "catalog:workshop-kit",
      quantity: 1,
      source: { mode: "paid-addon", purchaseRef: "order-line-123" },
      redemption: { mode: "per-date", dates: ["2027-04-02"] },
    },
  ],
};

const draft = sdk.createDraft({
  authorityId,
  issuerId,
  profile: { id: "event-entry", version: 1 },
  profileData,
  validity: { expiresAt: "2027-04-02T23:59:59.999Z" },
  usage: { mode: "single" },
  signingPolicy,
});
```

`access.mode: "dates"` uses the signed IANA time zone and an explicit calendar-date allowlist; `access.mode: "sessions"` uses explicit stable session references. `partySize` includes the primary attendee. Admission by this credential is intended to be atomic for the full party. If guests must arrive separately, MajikEvent issues distinct linked tickets.

Event inclusions share one signed structure. `included` represents a complimentary bundle item, `giveaway` represents a promotional or awarded item, and `paid-addon` represents an item purchased separately. A paid-add-on `purchaseRef` is a host-side order reference, not proof of payment; MajikEvent verifies settlement before issuing the entitlement. This PR validates and signs the entitlements but does not yet provide date/session/inclusion-scoped redemption; that is a separate implementation stage.

Event display metadata accepts `venue: "online"` as an alternative to the existing physical address object. This value is unsigned display data and never a join URL or online-access credential. MajikEvent resolves the join destination after successful verification.

## Domain values and profile views

- `MajikTicketDraft` is validated unsigned input with a generated UUIDv4 ticket ID.
- `MajikTicketDocument` is an immutable parsed logical document and remains unverified until the verifier returns `valid`.
- `FinalizedTicket` requires a structurally complete proof bundle but is not trusted solely because it was successfully parsed.
- `EventTicket`, `QueueTicket`, `BoardingPass`, `ReservationTicket`, `ClaimTicket`, and `AccessPass` are typed views of the same document model. Event-entry profile typing is based on the profile ID; the descriptor remains version `1`, with `EventTicketEntitlementProfileData` available for the complete entitlement-bearing shape.
- `TicketProfileRegistry` validates known built-in and application-defined profile / version pairs.

## Multi-party issuance sessions

The issuer exposes a portable checkpoint API for workflows that require a signer who is not available during the initial invocation:

```ts
const pending = await sdk.issuer.issue(draft);
const session = sdk.issuer.exportPending(pending);

// Store the JSON-safe session using an application-owned protected file/database.
// Do not serialize the in-memory PendingTicket handle itself.

const restored = await sdk.issuer.restorePending(session);
const withStaff = await sdk.issuer.collectSignature(restored, staffSignerId);
const complete = await sdk.issuer.finalize(withStaff);
```

`TicketIssuanceSession` is a versioned public-evidence checkpoint, not a serialized `PendingTicket`. It contains the frozen draft, the original issuance timestamp, the unsealed Majik Signature V2 envelope with signatures already collected, and the signer-proof references. It never contains MajikKey objects, private-key bytes, seeds, mnemonics, passphrases, or provider handles. Treat the file as sensitive ticket/transaction data because it includes the ticket claims and public proof artifacts.

`restorePending()` treats every session field as untrusted. It validates the schema and draft, reconstructs the original issue-time transcript, re-resolves the authority and roster from the configured trust resolvers, checks each signer ID/key ID/fingerprint/role/purpose/algorithm tuple against the currently authenticated signer identity, and cryptographically verifies every stored signature record before returning a new one-use pending handle. A signer or authority change, invalid proof, tampered reference, unsupported schema, expired ticket, or missing trust prevents restoration or continuation. The session remains unsealed until finalization, when the coordinator revalidates authorization and all proofs again.

The CLI provides `issue --pending-file`, `cosign`, and `finalize` using this API. Its Node filesystem adapter uses owner-only session files, exclusive output creation, a same-host lock, and atomic replacement. These controls are for one local filesystem host, not a distributed lock service. A session is still a copyable artifact: duplicating a checkpoint into multiple paths or hosts can create competing finalization attempts for the same ticket ID. The file lock does not prevent that; deployments must keep one authoritative session location and enforce ticket-ID uniqueness in their issuance store. Do not treat a checkpoint as anti-copy or replay-proof. See [CLI guide](CLI.md) for command syntax and stale-lock handling.

## Errors and CLI

`MajikTicketError` exposes stable library error codes. The package registers `mjktix` and the `majik-ticket` alias to the same executable. Implemented CLI operations delegate to the public `MajikTicket` facade and services, including draft validation, resumable issuance, inspection, verification, redemption, ledger inspection/export, and structural authority-bundle inspection. Structural trust inspection always reports `trustState: "unverified"`; root authentication and monotonic checkpoint advancement remain deployment-owned. The CLI emits the versioned `MJKTIX-CLI-RESULT` JSON envelope and stable exit codes 0–3. See [CLI guide](CLI.md).
