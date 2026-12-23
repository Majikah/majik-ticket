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
**Status:** Complete — delivered in merged PR #5; maintainer confirmed typecheck, build, and Vitest pass.

- [x] Define ticket, authority, event-profile, issuer, staff signer, holder, profile, validity, usage, transfer, and extension types.
- [x] Define immutable draft and ticket-value semantics.
- [x] Define root MajikTicket and typed profile extension / subclass strategy.
- [x] Define factory, issuer, verifier, redeemer, and profile-registry contracts.
- [x] Define ticket-authority, signer-provider, authority-context resolver, clock, trust-resolver, and redemption-store ports.
- [x] Define mandatory authority / issuer / staff signature-purpose semantics and event-owner-to-authority role mapping.
- [x] Define recipient acceptance and holder-binding contracts.
- [x] Define exact algorithm-policy and signer-allowlist contracts.
- [x] Define immutable base-ticket semantics, authority-context revision references, and the signed amendment/replacement boundary.
- [x] Define business-expiry and cryptographic-signature-expiry result semantics.
- [x] Define branded UUIDv4 identity types and CSPRNG-backed generation / validation for eventId and ticketId before signing.
- [x] Integrate Majik Signature's public MajikHash API and explicit digest algorithm identifiers; do not create a second registry.
- [x] Define typed errors, detailed verification results, and authorization results.
- [x] Define hard protocol limits and stricter application limits as Phase 1 validation contracts.
- [x] Define a version-neutral protocol-handler interface and strict dispatcher.
- [x] Define the V1 protocol module contracts.
- [x] Scaffold Commander command routing with injected handlers and honest not-implemented results.
- [x] Add API, type-contract, validator, and CLI tests.
- [x] Document public exports and provisional API stability.

**Exit:** satisfied. The typed scaffold compiles and passes the maintainer's local typecheck, build, and test suites without live authority keys, ticket data, network services, or a concrete CBOR codec.

## Phase 2 — MJKTIX V1 schema and deterministic CBOR

**Goal:** freeze the V1 logical payload and implement strict, deterministic binary serialization.  
**Status:** The V1 implementation candidate and maintainer validation are delivered for the currently declared Node.js `>=22.12.0` target. PR #17 added portable fixed-byte vectors, and the maintainer confirmed clean install, typecheck, build, and the full Vitest suite pass on 2026-12-22. Remaining release/security checklist gates (including secret-field exclusion) stay open; no additional JavaScript runtime is declared or claimed.

- [x] Resolve the V1 field and version model against the delivered Phase 1 domain contracts.
- [x] Define the top-level document, authenticated payload, proof map, and display-only metadata boundary.
- [x] Assign exact fixed integer map keys and define dynamic profile-data/metadata map ordering.
- [x] Define canonical payload domain separation and SHA3-512 payload/document digest scopes.
- [x] Freeze UUIDv4 text and 16-byte CBOR octet-order mapping.
- [x] Freeze MajikHash JSON/CBOR mapping and the opaque Majik Signature V2 proof boundary.
- [x] Define V1 canonical UTC timestamp representation and protocol hard parser ceilings.
- [x] Review and accept the V1 wire-contract candidate.
- [x] Implement the restricted deterministic-CBOR encoder and decoder.
- [x] Implement strict V1 payload/proof wire mapping and binary format detection.
- [x] Implement JSON normalization and inspection conversion.
- [x] Reject duplicate map keys, non-deterministic encodings, unsupported values, and unknown critical extensions.
- [x] Add positive and negative protocol tests plus the per-profile/policy payload-digest golden-vector matrix.
- [x] Add runtime-neutral fixed-byte CBOR vectors for integer width boundaries, UTF-8 text, mixed-key ordering, and nested values (PR #17).
- [x] Confirm byte-for-byte deterministic output on the currently declared Node.js target using the PR #17 fixed-byte vectors; additional runtime targets remain unclaimed.
- [x] Implement MJKTIX parse/serialize APIs through the V1 protocol handler.
- [x] Define generic typed ticket display metadata and the built-in `EventMetadata<TCustom>` contract (PR #14).
- [x] Integrate `@thezelijah/majik-money` with exact minor-unit metadata serialization (PR #15).
- [x] Support bounded inline image bytes in outer metadata and Base64 JSON inspection without changing signed payload semantics (PR #15).
- [x] Add metadata-only update semantics that produce a new immutable document snapshot while preserving payload/proofs (PR #16).
- [x] Prove metadata changes leave canonical payload bytes, payload/document digests, and signature proof material unchanged (PR #16).
- [ ] Define versioned external authority-context update and ticket-amendment records in their owning phase.

**Exit:** a V1 ticket document round-trips to one canonical CBOR representation and passes malformed-input and conformance suites.

## Phase 3 — Ticket authority and multi-party issuance

**Goal:** issue finalized tickets with mandatory authority and issuer signatures plus policy-controlled co-signatures. See [Phase 3 execution plan](docs/PHASE_3_PLAN.md).

- [x] Implement the initial MajikKey-backed `SignerProvider` / `TicketAuthorityProvider` using Majik Signature V2 (PR #18).
- [x] Resolve authority public-key references and sign through MajikKey handles without raw private-key export (PR #18).
- [x] Capture an immutable V1 issuance snapshot and purpose-bound authority/issuer signing transcripts over one canonical payload digest (PR #19).
- [x] Enforce authenticated authority signer-roster resolution through an injected resolver; recompute the canonical roster digest and match the ticket authority/version/reference (PR #20). The actual manifest-signature and trust-chain verifier is supplied by the host integration.
- [x] Implement the V1 draft-to-pending issuance coordinator and mandatory issuer signing (PR #20).
- [x] Enforce the mandatory authority signature on every finalized ticket (PR #20).
- [x] Enforce a distinct mandatory issuer signature (PR #20).
- [x] Implement explicit, all-of, and K-of-N threshold staff signer requirements (PR #20).
- [x] Enforce unique signer IDs, key IDs, public-key fingerprints, and purpose-specific statements (PR #20).
- [x] Enforce the exact selected multi-algorithm set for every signer through Majik Signature V2 (PR #20).
- [x] Implement optional / required bound-holder acceptance; bearer mode does not add a holder signature (PR #20).
- [x] Re-resolve trust/roster state and re-verify every collected proof before finalization (PR #20).
- [x] Apply and verify the Majik Signature V2 envelope policy commitment and seal (PR #20).
- [x] Create and verify a separate authority-signed finalization attestation over the sealed envelope (PR #20).
- [ ] Add authenticated key-rotation, delegation, compromise, and retirement procedures plus lifecycle tests (Phase 6).

**Exit:** the V1 issuance coordinator refuses to finalize unless all mandatory authority/issuer proofs and all policy-required staff/holder proofs are present, distinct, and cryptographically valid under the injected trust/roster resolutions. Consumer authenticity and eligibility verification is now delivered in Phase 4; durable redemption remains a separate phase.

## Phase 4 — Offline verification and eligibility evaluation

**Execution plan:** [Phase 4 plan](docs/PHASE_4_PLAN.md) · [Offline verification integration](docs/OFFLINE_VERIFICATION.md)

**Status:** Merged in PR #22. The maintainer confirmed that the full test suite passes; typecheck and build validation are not separately recorded in this roadmap.

**Goal:** verify a finalized MJKTIX V1 ticket without required network access and return explainable authenticity and eligibility results.

- [x] Reuse exact MJKTIX V1 parsing / version dispatch; reject unsupported formats and versions without downgrade.
- [x] Resolve authority trust independently from ticket-provided keys.
- [x] Verify authority, issuer, and policy-required staff signatures.
- [x] Verify optional / required holder acceptance and bound-holder presenter identity through a separate holder resolver.
- [x] Recompute canonical V1 payload bytes and SHA3-512 digest.
- [x] Enforce distinct signer, key, fingerprint, role, purpose, and exact algorithm bindings; reject partial or downgraded hybrid proofs.
- [x] Verify Majik Signature V2 envelope policy integrity and seal.
- [x] Rebuild and verify the separate authority finalization attestation over the exact sealed envelope.
- [x] Evaluate signed issuance time, not-before, and mandatory expiry using an injected clock and bounded skew tolerance (default zero, maximum five minutes).
- [x] Evaluate cached authenticated active / revoked status and expose missing, stale, invalid, and unavailable evidence.
- [x] Resolve referenced authority context and surface current, stale, missing, incomplete, forked, or invalid states.
- [x] Expose profile / caller-context eligibility through an injected evaluator.
- [x] Distinguish valid, invalid, ineligible, expired, not-yet-valid, revoked, untrusted, policy-incomplete, and indeterminate outcomes.
- [x] Keep parsing, cryptographic verification, eligibility, and stateful redemption separate.
- [x] Add end-to-end tests for signature verification, tampered claims, time boundaries, revocation freshness, bound holders, authority context, and caller eligibility.
- [x] Share canonical signer-purpose and finalization-attestation transcript builders between issuance and verification.

**Trust boundary:** the Phase 4 service is offline-capable and performs no network requests. TrustResolver, AuthoritySignerRosterResolver, TicketStatusResolver, HolderSignerResolver, and AuthorityContextResolver are host-supplied trust-bearing adapters. The host must authenticate authority roots, roster / manifest signatures and transitions, status evidence, holder identity, and authority-context revision chains using independently provisioned trust. The SDK validates resolver outputs and recomputes the normalized roster digest, but does not implement the root-trust / key-lifecycle system (Phase 6) or a signed status-feed distribution protocol.

**Exit:** satisfied by merged PR #22. The SDK verifies finalized V1 proofs and current eligibility from ticket plus local trust / status / context data, while returning indeterminate when required evidence is absent, stale, or unavailable.

## Phase 5 — Durable offline redemption

**Execution plan:** [Phase 5 plan](docs/PHASE_5_PLAN.md)

**Status:** Complete — the consolidated durable offline-redemption implementation was merged in [PR #25](https://github.com/Majikah/majik-ticket/pull/25) on 2026-12-23.

**Goal:** enforce one-time and limited-use policies locally and record authenticated redemption evidence.

- [x] Complete the redemption-store contract for idempotent, atomic consume, ordinal allocation, receipt persistence, and explicit coordination scope (PR #24 plus Phase 5 implementation).
- [x] Implement the Node.js reference local durable store with a same-host filesystem coordination boundary.
- [x] Prevent concurrent local processes sharing the store from exceeding a ticket's usage allowance.
- [x] Record authority, ticket ID, digest, redemption ID, scanner / verifier identity, ordinal, and timestamp.
- [x] Enforce single, limited, and unlimited usage modes within the local ledger.
- [x] Create and persist domain-separated signed Majik Signature V2 redemption receipts before reporting success.
- [x] Add receipt validation, trusted-signature verification, canonical export/import, duplicate detection, and conflicting-import outcomes.
- [x] Add ledger hash-chain integrity, explicit checkpoint export/restore, and fail-closed corruption / stale-lock behavior.
- [x] Document same-host coordination and disconnected / multi-host limitations.
- [x] Complete maintainer validation and merge the durable implementation and regression coverage (PR #25).

**Exit:** implementation, regression coverage, and maintainer review are complete; Phase 5 is closed.

## Phase 6 — Authority manifests, trust lifecycle, and optional synchronization

**Execution plan:** [Phase 6 plan](docs/PHASE_6_PLAN.md)

**Status:** Complete — the Phase 6 core authority-trust lifecycle and receipt reconciliation/synchronization service were merged in [PR #26](https://github.com/Majikah/majik-ticket/pull/26) on 2026-12-23. Concrete authenticated LAN/cloud transports, protected key backup/recovery, and retention enforcement remain deployment integrations rather than core SDK dependencies.

**Goal:** manage ticket authority, staff roster, key rotation, revocation, and multi-device operations.

- [x] Specify deterministic-CBOR authority manifests and portable trust bundles with a pinned out-of-band root.
- [x] Define and implement manifest revision chains, predecessor digests, external high-water checkpoints, and rollback/fork rejection.
- [x] Define authority-key rotation with a scheduled effective time and proof of possession from the replacement key.
- [x] Define the operational boundary for key generation, backup, root compromise, recovery, and retirement; private-key generation and backup remain the responsibility of Majik Key or the host's protected provider.
- [x] Implement signed roster revisions for authority/staff enrollment, role changes, and removal.
- [x] Implement authority-signed issuer delegations and enforce the `ticket.issue` scope against the ticket's signed issuance time.
- [x] Implement signed cumulative revocation snapshots and signed profile-context updates with predecessor-linked revisions.
- [x] Decide the V1 expiry boundary: a context update never extends a ticket's signed `expiresAt`; issue a replacement ticket when the new schedule exceeds it. No separate expiry amendment is introduced in V1.
- [x] Implement manifest, status, and context freshness policies with explicit stale / missing / invalid outcomes.
- [x] Bind metadata refresh to exact HTTPS origins in authenticated authority configuration; the ticket-provided URL is not trusted.
- [x] Implement deterministic receipt reconciliation, exact-duplicate collapse, and explicit redemption-ID / ordinal / policy / validity conflicts.
- [x] Add a transport-neutral synchronization service and store port without adding a network dependency to the core.
- [x] Define signed audit and receipt retention policy fields; actual retention enforcement remains the host storage operator's responsibility.
- [ ] Implement and review concrete authenticated local-network and cloud transport adapters.
- [x] Complete maintainer validation and merge of the consolidated Phase 6 implementation (PR #26).

**Exit:** satisfied by merged PR #26. The SDK supplies the authority-record, trust-resolution, receipt-reconciliation, and transport-neutral synchronization core; protected key backup, authenticated transport, and retention enforcement remain explicit host/deployment responsibilities.

## Phase 7 — CLI, integrations, and adversarial hardening

**Execution plan:** [Phase 7 plan](docs/PHASE_7_PLAN.md)

**Status:** In progress — Batch 1 adds multi-organizer event isolation, event-scoped eligibility, cross-ticket payload/proof substitution, expiry tampering, holder/device binding, and explicit bearer-copy limitation tests in PR #27.

**Goal:** operationalize the shared API through Commander and validate the system against realistic misuse.

- [ ] Implement all documented mjktix commands through shared services.
- [ ] Implement safe key-handle / provider selection.
- [ ] Implement structured JSON output and stable exit codes.
- [ ] Add import / export and diagnostics for local trust and redemption ledgers.
- [ ] Implement an opt-in metadata-refresh provider with HTTPS, redirect, destination, timeout, content-type, and response-size restrictions.
- [ ] Preserve cached local metadata when an external refresh fails or is rejected; keep refresh separate from parse, verify, and redeem.
- [ ] Add fuzzing and malformed-CBOR suites.
- [x] Add cross-organizer trust isolation, eventId-to-scanner binding, payload/proof injection rejection, holder-bound presenter mismatch, expiry-extension rejection, and bearer-copy limitation E2E tests (PR #27).
- [ ] Complete the remaining signer substitution, downgrade, manipulated-clock, replay, and stale-revocation adversarial matrix.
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
