# MajikTicket Architecture and Design

**Status:** Phases 1–6 core services are delivered. Phase 3 provides Majik Key signing and multi-party issuance; Phase 4 provides consumer verification and eligibility; Phase 5 provides durable same-host redemption; Phase 6 provides root-pinned authority trust records, key transitions, issuer delegation, signed status/context, and transport-neutral receipt synchronization (PR #26). Phase 7 Batch 1 security-boundary tests were merged in PRs #27–#28. Operational CLI handlers, optional metadata refresh, application integrations, and further adversarial hardening remain open.

## 1. Architectural objectives

MajikTicket should be a small, protocol-centered library with offline-first verification and an explicit stateful redemption boundary. Ticket profiles add domain claims without duplicating the cryptographic and file-format core.

The architecture must preserve five separations:

1. **Domain model vs. wire format:** typed ticket values do not own CBOR encoding.
2. **Parsing vs. verification:** parsing establishes structure, not authenticity.
3. **Verification vs. redemption:** cryptographic / policy verification does not consume a ticket.
4. **Event authority vs. actor identity:** the authority key is mandatory and distinct from issuer / staff keys.
5. **Core vs. infrastructure:** local storage, clock, key providers, trust stores, and optional sync are injected ports.

## 2. Layered architecture

~~~text
Public API
  MajikTicket / Draft / Factory / Issuer / Verifier / Redeemer
             |
Domain and Policy
  ticket profiles / validity / usage / signer policy / result model
             |
Protocol Boundary
  version-neutral dispatcher / protocol handler contract
             |
MJKTIX V1 Handler
  V1 schema / validation / canonicalization / proofs / wire mapping
             |
Core Infrastructure
  deterministic CBOR / bounds / errors / shared primitives
             |
Adapters and Ports
  Majik Key / Majik Signature / clock / trust resolver / redemption store
             |
Optional Applications
  MajikEvent orchestration / CLI / scanner UI / local sync / cloud adapter
~~~

The core parser, verifier, and local redeemer must not make a network request. Application integrations decide where trust bundles and redemption state are stored.

## 3. Package dependency direction

The intended direction is:

~~~text
MajikEvent (higher-level event SDK)
  | composes / implements MajikTicket ports
  +---- MajikKey
  |
  +---- MajikTicket
           |
           +---- TicketAuthorityProvider (port)
           +---- AuthorityContextResolver (port)
           +---- AuthoritySignerRosterResolver (port)
           +---- HolderSignerResolver (port)
           +---- SignerProvider
           +---- TrustResolver
           +---- ClockProvider
           +---- RedemptionStore
           +---- Majik Key adapter
           +---- Majik Signature adapter
~~~

MajikEvent composes MajikKey and MajikTicket and implements the generic authority, roster-resolution, holder-resolution, and trust ports declared by MajikTicket. MajikTicket must never import MajikEvent, including through type-only imports, path aliases, or build-time package references. This avoids a dependency cycle, keeps the ticket SDK independently usable, and allows queue, transport, reservation, and other applications to supply their own authority implementations.

A dedicated authority key should be created or loaded through Majik Key. For event tickets, MajikEvent retains a Majik Key handle / provider reference for its event-owner key; it never places a raw seed in ticket data or routine public objects. A signer adapter asks Majik Key to sign; it never extracts the private key to implement signing itself.

## 4. Core module responsibilities

### Domain

Defines immutable ticket drafts and finalized ticket values, authority and issuer descriptors, signer roles, validity, usage policy, holder policy, ticket profiles, verification results, redemption receipts, and typed errors.

### Factory

Provides one validated path for creating drafts and parsing supported representations. It delegates version selection and wire decoding to protocol handlers. JSON parsing, CBOR parsing, and generic file parsing must converge on the same normalized domain validation.

The root `MajikTicket` façade exposes profile-specific draft helpers for each built-in profile and corresponding issuance shortcuts. These methods supply the built-in descriptor, then delegate to the configured factory/profile registry and issuer. Event-format helpers supply the signed `in-person`, `online`, or `hybrid` attendance claim; they do not interpret event categories or own scheduling, inventory, payment, or join authorization, which remain in MajikEvent.

### Issuer

Coordinates the V1 issuance lifecycle through `MajikTicketIssuanceCoordinator` (PR #20), which implements `TicketIssuerPort`. It freezes the canonical claims, resolves an authenticated signer-roster result and independently trusted authority/signer descriptors, collects mandatory authority and issuer signatures, and applies explicit, all-of, K-of-N staff and optional/required bound-holder requirements. Every role signs a purpose-specific transcript over the same canonical payload. Before finalization it re-resolves authorization, verifies every V2 record, applies and verifies the issuer envelope policy and seal, then creates a separate authority-signed finalization attestation. A finalized ticket remains `unverified` to consumers until Phase 4 verification. The concrete trust store and roster-signature/key-transition verifier are host-injected integrations, not embedded in this service.

### Verifier

`MajikTicketVerificationService` is the concrete MJKTIX V1 consumer verifier behind the `MajikTicketVerifier` port façade. It rebuilds the canonical payload / SHA3-512 digest, verifies authority, issuer, required staff and bound-holder records against independently resolved public keys, checks exact algorithm policy, validates the V2 envelope seal and issuer policy commitment, and verifies the separate authority finalization attestation. It then evaluates issuance / not-before / expiry, locally cached status, authenticated authority-context revisions, and optional profile / caller context. It performs no network or redemption-store I/O. Missing or stale evidence is indeterminate; a parsed document remains unverified until this service returns `valid`.

The verifier deliberately consumes trust assertions through adapters. The host must authenticate the authority roster, holder identity, status / revocation evidence, and authority-context chain. The SDK recomputes roster digests and validates references but does not implement the authority's root trust store, manifest-signature policy, or key lifecycle.

### Redeemer

Consumes a verified ticket through an injected `RedemptionStore` and required local `TicketRedemptionReceiptSigner`. The store resolves a prior redemption ID before time checks, serializes new admissions within its coordination scope, allocates the ordinal, invokes receipt signing, and commits the ledger record plus signed receipt before returning success. `FileRedemptionStore` is the Node.js reference adapter: a canonical JSON snapshot with SHA3-512 record chaining, same-host lock file, and atomic replacement writes. It must not claim global uniqueness when disconnected scanners do not share state.

### Ticket-profile registry

Maps profile identifiers and versions to schemas, validators, and typed projections. Unknown critical profiles fail closed. A profile must not alter common signature, authority-trust, expiry, or usage invariants. The built-in event-entry profile uses descriptor version 1 for both basic claims and complete signed entitlements, including attendance mode, explicit date/session access, party size, seat assignments, and item inclusions. A single profile handler validates the shape; common draft and document APIs do not carry a profile-version type parameter.

### Protocol dispatcher

Reads only the version discriminator fields needed for safe dispatch, bounds the document before deeper processing, and delegates to one isolated handler. It never tries another version after a failed parse or verification.

### Adapters

- **Majik Key adapter:** `MajikKeySigningProvider` resolves detached public verification-key descriptors and authority identities and delegates selected-algorithm signing through Majik Signature V2. The adapter does not export private key bytes; it can resolve a bound holder by application reference and fingerprint (PRs #18/#20).
- **Majik Signature adapter:** owns V2 signature records, exact multi-algorithm signing/verification, envelope policy, seal, and MajikHash primitives. The coordinator uses signed purpose markers and V2 envelope operations; it never reimplements the cryptographic formats (PR #20).
- **Authority trust service:** `AuthorityTrustService` validates the out-of-band root pin, contiguous signed manifest chain, key-transition proofs, exact historical rosters, issuer delegations, signed status snapshots, and profile-context chains. It implements the resolver ports without network I/O.
- **Authority-context resolver:** supplies authenticated, versioned profile context (for example, the latest event schedule amendment) and reports freshness / completeness. MajikEvent implements the event-specific resolver.
- **Storage adapter:** `FileRedemptionStore` provides same-host durable atomic redemption, receipt persistence, export/import, hash-chain validation, checkpointed restore, and receipt enumeration. Other runtimes provide a transactional store through `RedemptionStore` / `RedemptionReceiptSyncStore`.
- **Receipt signer / verifier:** `MajikKeyRedemptionReceiptSigner` signs redemption receipts; `MajikTicketRedemptionReceiptVerifier` validates them against independent trust. Authority-control records use `MajikKeyAuthorityRecordCrypto` for signing and `MajikSignatureAuthorityRecordVerifier` for public-key-only verification.
- **Clock adapter:** current-time source and explicit skew configuration.

### Identifier and digest handling

MajikTicket reuses the public `MajikHash` value object and hash-algorithm registry supplied by Majik Signature. The Majik Signature adapter is the single integration boundary for digest creation, parsing, and serialization; MajikTicket must not introduce a parallel hash registry or custom digest object.

The domain model keeps `TicketId` and `EventId` (distinct UUIDv4-branded identifiers), `AuthorityId` (opaque principal identifier), key IDs, and `MajikHash` content digests as distinct types. Both UUIDs are CSPRNG-generated; every digest retains its explicit algorithm ID through JSON and CBOR. Canonical input and domain separation are protocol-versioned, not delegated to object stringification. See the normative [MJKTIX specification](../MJKTIX_SPEC.md), §§5.1, 7.8, and 9.5–9.6, for identity, fingerprint, and digest semantics.

## 5. Ticket authority and signer policy

The authority key is the root signer for the ticket context. It must sign every ticket payload and the finalization attestation. Issuer and staff signers are distinct actor identities authorized by the ticket authority.

The signer policy is captured before the first signature is created. It must identify mandatory roles, required signer identities or groups, threshold semantics, exact algorithm requirements, and relevant roster / policy version. A signer cannot add a new requirement or change the algorithm set after seeing other signatures.

For offline verification, the authority trust anchor must be provisioned independently. The authority-authenticated roster / manifest binds issuer and staff keys to signer IDs and roles. A ticket may carry the roster version / digest and public descriptors needed for local verification, but those descriptors are trusted only after the authority signature is valid.

A single key or signer identity must not satisfy two distinct required signer slots unless a future explicit policy defines and authenticates that role overlap. V1 should default to distinct authority and issuer identities.

## 6. Validity, cryptographic expiration, and usage state

The signed ticket payload carries validFrom (optional) and expiresAt (mandatory). The verifier evaluates these claims using an injected clock and bounded skew policy.

Majik Signature validUntil applies to cryptographic signature acceptance. It is not the ticket's business expiry. The implementation must define a consistent mapping that keeps each required signature valid at least through the ticket's expiry. A longer crypto-validity period may support audit verification; it never extends redemption eligibility.

The signed usage policy is immutable. Actual redemptions are recorded separately. The store needs a transaction / atomic consume contract so concurrent local scanners cannot exceed the ticket's maximum count within the store's coordination scope.

## 7. Offline verification and redemption

Phase 4 verification uses the ticket, independent local authority trust, the exact authenticated roster snapshot pinned by the ticket, current locally cached status / revocation evidence, and any referenced authority context. The verifier implementation performs no network requests. Each resolver must be backed by local material for a deployment to operate offline; the host is responsible for validating authority signatures, root transitions, current status, and revision-chain authenticity. Missing or stale data yields `indeterminate`, not a successful verification.

The time check uses an injected clock. Clock-skew tolerance defaults to zero and is explicitly bounded to five minutes. The verifier checks ticket issuance, not-before, and mandatory expiry, and rejects signer, seal, and attestation timestamps too far ahead of the verifier clock.

Offline redemption adds state. A local store can prevent duplicate use on that device or among scanners sharing that store. Independent disconnected stores cannot coordinate a global count. The API and CLI must report the coordination scope and avoid implying otherwise.

Optional synchronization can exchange authority manifests, status records, authority-context amendments, redemption receipts, and ledger deltas. It remains a Phase 6 adapter layered above the core and must define conflict handling, receipt deduplication, authenticated quota allocation, rollback protection, and stale-state behavior. The reference file adapter does not coordinate multiple hosts.

## 7.1 Authority trust and synchronization implementation

Authority manifests, status snapshots, and context updates are deterministic-CBOR signed records with separate signature purposes. The root trust anchor is never embedded in its own trust bundle. Roster and delegation revisions are append-only; historical tickets resolve the exact roster digest they signed against. Key rotation is scheduled and requires replacement-key proof of possession.

Receipt synchronization sits above the store through an injected transport port. The coordinator validates and reconciles receipt history before import, reports conflicts instead of choosing a last-write-wins result, and sends bounded batches. MajikTicket supplies no HTTP service or LAN discovery. A deployment remains responsible for peer authentication, transport confidentiality/integrity, authorization, rate limits, and network egress restrictions.

## 8. Authority-context updates and event rescheduling

MajikTicket owns the generic verification boundary; MajikEvent owns the event domain. A reschedule of the same event keeps the same `eventId` and event authority. MajikEvent appends a separately signed schedule amendment with a monotonic revision and predecessor digest. It does not rewrite existing tickets, rotate event identity, or reissue unaffected tickets.

The event-entry profile binds a ticket to an event ID and the schedule revision known at issuance. Event-entry@1 can also sign the attendance mode, explicit date/session allowlist, total party size, optional seat assignments, and inclusion grants. Complimentary bundle items, giveaways, and separately paid add-ons share one inclusion representation; payment settlement and catalogue resolution remain MajikEvent responsibilities. This profile PR does not change redemption accounting: date/session/inclusion-scoped consumption and scope-aware receipts are a separate follow-on. During verification, the injected `AuthorityContextResolver` supplies an authenticated current context and its freshness state. The verifier can distinguish a ticket that remains valid for the same event under a newer schedule from one whose event has been cancelled or whose local schedule data is stale. It must not treat a missing update feed as proof that no reschedule occurred.

Authority-context updates cannot override the ticket's mandatory absolute `expiresAt`. If the new event schedule is outside that interval, V1 requires a replacement ticket unless a future, separately signed ticket-amendment format has been approved. Ticket amendments, if introduced, are separate append-only documents linked to the base ticket digest and an amendment chain; they never mutate the original .mjktix bytes. See [Authority updates and amendments](AUTHORITY_UPDATES.md).
## 9. Protocol-versioned implementation model

The proposed layout follows an isolated handler pattern:

~~~text
src/
  index.ts
  cli.ts
  adapters/
    majik-key/
    majik-signature/
    trust/
    redemption-store/
    clock/
  core/
    cbor/
    errors/
    bounds/
    types/
  protocol/
    protocol-handler.ts
    dispatch.ts
    v1/
      index.ts
      handler.ts
      types.ts
      payload.ts
      validator.ts
      canonical.ts
      proofs.ts
      wire.ts
  profiles/
    registry.ts
    event-entry/
    queue/
    boarding/
    reservation/
    claim/
  services/
    factory.ts
    issuer.ts
    verifier.ts
    redeemer.ts
  cli-core/
    program.ts
    commands/
    operations.ts
    io.ts
    output.ts
test/
  unit/
  protocol/
  security/
  cli/
~~~

This is a target responsibility map, not a commitment that every directory or class must be created in Phase 1. Avoid empty abstractions; add a module when its contract or implementation has a clear consumer.

Each protocol generation owns its own payload types, validator, canonicalization, proof interpretation, and wire mapper. Shared code may provide bounds, generic results, and provider interfaces only when their semantics are truly version-neutral.

## 10. DRY and dependency rules

- One shared validator per logical schema boundary; avoid duplicate rules in CLI and API layers.
- One CBOR codec boundary with protocol-versioned mappers.
- One signature adapter for all service methods.
- One canonical payload builder used by issuance and verification.
- One policy evaluator used by detailed and boolean verification methods.
- One atomic redemption-store operation used by every caller.
- No profile-specific custom CBOR parsing.
- No duplicated cryptographic primitives.
- No network calls from parser, verifier, or local redeemer.
- No private-key exports from provider adapters.
- No MajikEvent import from MajikTicket.
- No silent default to a weaker algorithm or older protocol.

## 11. CLI architecture

The CLI is a thin Commander presentation layer over the same factory, issuer, verifier, and redeemer services. It handles argument parsing, safe local I/O, human / JSON output, and exit codes. It must not create a second implementation of ticket signing, verification, or usage enforcement.

The CLI core should accept injected handlers so command registration and argument validation can be tested without live keys or file-system side effects. An unimplemented operation returns a typed not-implemented failure and must not claim success.

See CLI.md for the proposed commands and safety requirements.
