# MajikTicket Roadmap

This roadmap is phase-gated. Design and specification precede implementation. Dates are intentionally not committed; a phase advances when its exit criteria are reviewed and met.

## Phase 0 — Repository and design foundation

**Goal:** establish product scope, terminology, trust roles, lifecycle, threat model, file-format direction, architecture, and contributor workflow.  
**Status:** Complete — maintainer-approved design baseline, accepted 2026-12-22 through merged PRs #1–#3.

- [x] Review the broad ticket scope: event, queue, boarding, reservation, claim, and access profiles.
- [x] Approve the mandatory generic ticket-authority signature and separate issuer signature.
- [x] Approve team signer policies and the treatment of duplicate / overlapping signer roles.
- [x] Approve bearer and holder-bound ticket behavior and recipient-acceptance options.
- [x] Review definite expiry, usage modes, local redemption state, and offline limitations.
- [x] Approve the dependency direction: MajikEvent → MajikTicket; MajikEvent implements generic authority/provider ports and MajikTicket never imports MajikEvent.
- [x] Review the MJKTIX V1 protocol, payload, container, and CBOR proposal.
- [x] Review signature-expiration mapping, envelope sealing, and finalization attestation.
- [x] Review offline authority-trust provisioning, key rotation, revocation, and authority-context freshness assumptions.
- [x] Approve append-only, authority-signed event schedule amendments and the distinction between event-context updates and ticket-level amendments.
- [x] Review architecture, API surface, lifecycle, CLI, and threat model.
- [x] Record unresolved questions with the phase that must resolve them.
- [x] Confirm Phase 0 does not introduce runtime implementation or CI workflows.

**Exit:** satisfied. Phase 0 establishes an approved documentation and design baseline only. Open decisions remain assigned to their owning phases; no implementation behavior, MJKTIX V1 conformance, or wire-format freeze is inferred.

## Phase 1 — Domain model and API contracts

**Goal:** create the typed TypeScript library scaffold and stable responsibility boundaries before implementing CBOR or cryptographic operations.  
**Status:** Ready to start after the Phase 0 closeout; not started. See [Phase 1 execution plan](docs/PHASE_1_PLAN.md).

- [ ] Define ticket, authority, event-profile, issuer, staff signer, holder, profile, validity, usage, transfer, and extension types.
- [ ] Define immutable draft and ticket-value semantics.
- [ ] Define root MajikTicket and typed profile extension / subclass strategy.
- [ ] Define factory, issuer, verifier, redeemer, and profile-registry contracts.
- [ ] Define ticket-authority, signer-provider, authority-context resolver, clock, trust-resolver, and redemption-store ports.
- [ ] Define mandatory authority / issuer / staff signature-purpose semantics and event-owner-to-authority role mapping.
- [ ] Define recipient acceptance and holder-binding contracts.
- [ ] Define exact algorithm-policy and signer-allowlist contracts.
- [ ] Define immutable base-ticket semantics, authority-context revision references, and the signed amendment/replacement boundary.
- [ ] Define business-expiry and cryptographic-signature-expiry result semantics.
- [ ] Define branded UUIDv4 identity types and CSPRNG-backed generation / validation for eventId and ticketId before signing.
- [ ] Integrate Majik Signature's public MajikHash API and explicit digest algorithm identifiers; do not create a second registry.
- [ ] Define typed errors, detailed verification results, and authorization results.
- [ ] Define hard protocol limits and stricter application limits.
- [ ] Define a version-neutral protocol-handler interface and strict dispatcher.
- [ ] Define the V1 protocol module contracts.
- [ ] Scaffold Commander command routing with injected handlers and honest not-implemented results.
- [ ] Add API, type-contract, validator, and CLI tests.
- [ ] Document public exports and provisional API stability.

**Exit:** a complete typed scaffold can be compiled and tested without live authority keys, ticket data, network services, or a concrete CBOR codec.

## Phase 2 — MJKTIX V1 schema and deterministic CBOR

**Goal:** freeze the V1 logical payload and implement strict, deterministic binary serialization.

- [ ] Resolve V1 open decisions in MJKTIX_SPEC.md.
- [ ] Approve exact protocol / payload / container / profile version fields, including generic authority identity and profile-scoped event identity.
- [ ] Approve canonical payload construction and domain separation.
- [ ] Freeze UUIDv4 validation and canonical JSON / 16-byte CBOR mappings for eventId and ticketId.
- [ ] Freeze digest scopes, MajikHash JSON / CBOR mappings, and domain-separation framing.
- [ ] Publish golden vectors for UUID encoding, key fingerprints, payload / envelope digests, and amendment predecessor digests.
- [ ] Implement deterministic RFC 8949 core-deterministic CBOR encoding.
- [ ] Implement strict CBOR parsing and V1 wire mapping.
- [ ] Implement JSON normalization and inspection conversion.
- [ ] Enforce bounded input size, nesting depth, collection counts, string lengths, and byte-string lengths.
- [ ] Reject duplicate map keys, disallowed indefinite-length items, non-deterministic encodings, and unknown critical fields.
- [ ] Add positive, negative, cross-runtime, and golden-vector tests.
- [ ] Implement .mjktix file read / write APIs.
- [ ] Define versioned representations and digest rules for authority-context updates and any ticket-amendment document; never mutate finalized ticket bytes.

**Exit:** a V1 ticket document round-trips to one canonical CBOR representation and passes malformed-input and conformance suites.

## Phase 3 — Ticket authority and multi-party issuance

**Goal:** issue finalized tickets with mandatory authority and issuer signatures plus policy-controlled co-signatures.

- [ ] Implement Majik Key and Majik Signature adapters against verified SDK contracts.
- [ ] Implement authority key references without exporting secret material.
- [ ] Implement authenticated authority signer-roster / policy resolution.
- [ ] Implement ticket draft validation and issuer signing.
- [ ] Enforce the mandatory authority signature on every ticket.
- [ ] Enforce the distinct issuer signature.
- [ ] Implement explicit, all-of, and threshold staff signer requirements.
- [ ] Enforce unique signer identities and purpose-specific statements.
- [ ] Enforce the exact selected multi-algorithm set for each required signer.
- [ ] Implement optional / required holder acceptance.
- [ ] Revalidate every proof and policy before finalization.
- [ ] Apply the Majik Signature envelope seal.
- [ ] Create and verify the separate authority finalization attestation.
- [ ] Add key-rotation and delegated-signer tests.

**Exit:** finalized V1 tickets cannot be produced unless every mandatory and policy-required proof is present and valid.

## Phase 4 — Offline verification and eligibility evaluation

**Goal:** verify a ticket without a required network connection and return detailed, explainable results.

- [ ] Implement strict V1 version dispatch.
- [ ] Resolve authority trust from independently provisioned local trust material.
- [ ] Verify authority, issuer, and policy-required staff signatures.
- [ ] Resolve and validate current authority-context revision chains, reporting stale, missing, forked, or invalid update state.
- [ ] Verify exact algorithm requirements and reject partial / downgraded proofs.
- [ ] Verify envelope seal and finalization attestation.
- [ ] Verify holder acceptance and holder-binding rules.
- [ ] Evaluate not-before and mandatory expiry using an injected clock and explicit skew policy.
- [ ] Evaluate event, profile, gate, venue, route, and caller-supplied context.
- [ ] Evaluate cached revocation / status evidence with freshness reporting.
- [ ] Distinguish valid, expired, not-yet-valid, revoked, untrusted, malformed, and policy-incomplete states.
- [ ] Keep parsing, signature verification, and redemption authorization separate.
- [ ] Add offline verification and trust-bundle tests.

**Exit:** a verifier establishes authenticity and current eligibility from local ticket and trust data, while reporting unavailable or stale external state.

## Phase 5 — Durable offline redemption

**Goal:** enforce one-time and limited-use policies locally and record authenticated redemption evidence.

- [ ] Define the redemption-store interface and atomic consume operation.
- [ ] Implement a reference local durable store.
- [ ] Prevent concurrent local scanners from exceeding a ticket's usage allowance.
- [ ] Record ticket ID, redemption ID, scanner / verifier identity, ordinal, and timestamp.
- [ ] Define partial-use and repeated-use semantics for limited and unlimited tickets.
- [ ] Create signed redemption receipts.
- [ ] Handle storage corruption, rollback, backup restore, and duplicate receipt import.
- [ ] Document single-device, shared-local-network, pre-allocated-quota, and synchronized deployments.
- [ ] Test duplicate presentation, concurrency, process restart, and failure atomicity.

**Exit:** a coordinated local verifier cannot redeem beyond the allowed count, and its coordination boundary is explicit.

## Phase 6 — Authority manifests, trust lifecycle, and optional synchronization

**Goal:** manage ticket authority, staff roster, key rotation, revocation, and multi-device operations.

- [ ] Specify the authority manifest / trust-bundle format.
- [ ] Define authority-key generation, backup, rotation, compromise, recovery, and retirement.
- [ ] Define authority-signed staff enrollment, role changes, and signer removal.
- [ ] Define issuer delegation and roster-version handling.
- [ ] Define signed revocation, cancellation, and authority-context update records.
- [ ] Decide whether a later protocol version supports separately signed, allow-listed ticket expiry amendments or requires replacement tickets when expiry is exceeded.
- [ ] Define freshness and stale-state policy for offline verifiers.
- [ ] Define redemption-ledger export, merge, deduplication, and conflict handling.
- [ ] Add optional local-network and cloud synchronization adapters without making them core dependencies.
- [ ] Define audit and privacy-retention behavior.

**Exit:** organizer-controlled authority trust and status can be distributed and updated while preserving offline operation and clear staleness warnings.

## Phase 7 — CLI, integrations, and adversarial hardening

**Goal:** operationalize the shared API through Commander and validate the system against realistic misuse.

- [ ] Implement all documented mjktix commands through shared services.
- [ ] Implement safe key-handle / provider selection.
- [ ] Implement structured JSON output and stable exit codes.
- [ ] Add import / export and diagnostics for local trust and redemption ledgers.
- [ ] Add fuzzing and malformed-CBOR suites.
- [ ] Add signer substitution, downgrade, expiry, replay, and stale-revocation suites.
- [ ] Add event, queue, boarding, reservation, and claim profile tests.
- [ ] Review dependency, packaging, and supported runtime compatibility.
- [ ] Design CI and security automation with explicit workflow permissions.
- [ ] Review the threat model and publish operational guidance.

**Exit:** the CLI and SDK share one tested behavior surface and pass the security-focused release gates.

## Phase 8 — Stable release and future extensions

**Goal:** release a stable package and protocol with compatibility and migration commitments.

- [ ] Freeze MJKTIX V1 after conformance vectors and independent review.
- [ ] Freeze public TypeScript exports and error codes.
- [ ] Complete API, protocol, CLI, security, and integration documentation.
- [ ] Verify package contents, exports, executable aliases, and installation behavior.
- [ ] Publish migration and compatibility guidance.
- [ ] Complete a release security review.
- [ ] Tag and publish a stable release.

**Exit:** V1 is documented, interoperable, packaged, and supported under an explicit compatibility policy.
