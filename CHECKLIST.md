# MajikTicket Development and Security Checklist

This is the working implementation and release gate for MajikTicket. Items are not complete merely because they are described in a plan. Check an item only after its implementation or review evidence exists. The [roadmap](ROADMAP.md) summarizes phase status; [implementation history](docs/IMPLEMENTATION_HISTORY.md) preserves completed-phase context. The normative protocol reference is [MJKTIX_SPEC.md](MJKTIX_SPEC.md).

## Phase 0 — Repository and design foundation

**Status:** Complete (2026-12-22). Evidence: maintainer-accepted design baseline in merged PRs [#1](https://github.com/Majikah/majik-ticket/pull/1), [#2](https://github.com/Majikah/majik-ticket/pull/2), and [#3](https://github.com/Majikah/majik-ticket/pull/3). A checked Phase 0 item confirms that the design requirement is documented and accepted; it does not assert runtime implementation, V1 conformance, or completion of any later-phase checklist.

- [x] Product scope includes event, queue, boarding, reservation, claim, and extensible ticket profiles.
- [x] Terminology separates ticket authority, issuer, staff co-signer, holder, verifier, and redeemer.
- [x] Every finalized ticket requires a generic ticket-authority signature; event-entry tickets use the dedicated MajikEvent event-owner key for this role.
- [x] Every finalized ticket requires a separate ticket-issuer signature.
- [x] Staff signer policy supports explicit required identities and carefully defined group / threshold behavior.
- [x] Recipient acceptance is optional by default and explicitly configurable.
- [x] Business expiry, signature expiration, and redemption count are distinct.
- [x] Every finalized ticket has an absolute expiresAt timestamp.
- [x] Offline verification and offline redemption limitations are documented.
- [x] Event rescheduling uses a signed, append-only context update and does not mutate or reissue unaffected tickets.
- [x] Event-context amendments cannot override a ticket's mandatory expiresAt.
- [x] Ticket-scoped amendments, if added in a later version, are separate signed records linked to the original digest and amendment chain.
- [x] MajikEvent composes MajikKey and MajikTicket; MajikTicket defines generic ports and never imports MajikEvent, including type-only imports.
- [x] MJKTIX V1 format and CBOR-first encoding are specified as a draft.
- [x] Protocol, payload, container, profile, and signature-envelope versions are distinct.
- [x] Architecture, lifecycle, threat model, API surface, CLI direction, and phase decisions are documented.
- [x] Contributor guide and PR template are present.

## Domain model and API contracts

- [x] MajikTicketDraft is distinct from parsed and structurally finalized ticket values; a draft has no proof bundle and cannot be verified or redeemed (existing domain model; reinforced by PR #20).
- [x] MajikTicket documents and finalized values are immutable snapshots; finalization returns a new value and never mutates an issued ticket.
- [x] Typed EventTicket, QueueTicket, BoardingPass, ReservationTicket, ClaimTicket, and AccessPass projections share the common root protocol.
- [x] Authority, issuer, and signer identities use stable identifiers; eventId remains profile-specific for event tickets.
- [x] EventId and TicketId are distinct UUIDv4-branded types generated with a CSPRNG.
- [x] EventId is independent of authority keys and remains stable across rescheduling and operational-key rotation.
- [x] AuthorityId, EventId, key IDs, TicketId, signer IDs, and content digests remain distinct types.
- [x] TicketId is generated before signing and is immutable thereafter.
- [x] Public signer-key descriptors are separate from independently trusted authority/signer configuration (PR #20).
- [x] Issuer and staff authorization is accepted only through an injected resolver returning an authenticated, digest-matching authority roster (PR #20); actual manifest verification remains the resolver's responsibility.
- [x] Signer IDs, key IDs, and MajikKey fingerprints are unique across the selected signing roles; duplicate records cannot satisfy multiple requirements (PR #20).
- [x] Holder identity and recipient-acceptance semantics are explicit.
- [x] Bearer and bound-holder modes are explicit.
- [x] Ticket validity and usage policy are immutable signed claims.
- [x] Extensions are namespaced, bounded, and versioned; implicit V1 encoding remains byte-compatible and later versions are explicit (PR #20).
- [x] Unknown critical profile fields fail closed.
- [x] Provider ports are narrow and dependency-injected.
- [x] MajikTicket has no MajikEvent dependency, including type-only imports. MajikEvent can implement `TicketAuthorityProvider`, `AuthorityContextResolver`, `AuthoritySignerRosterResolver`, and `HolderSignerResolver` (PR #20).
- [x] Public issuance APIs and new resolver ports include JSDoc and stable typed errors (PR #20).

## Display metadata and event metadata

- [x] Define a typed generic ticket display-metadata contract that can be specialized by ticket profile and application (PR #14).
- [x] Define `EventMetadata<TCustom>` with required `name` and `startsAt`, plus validated optional event-display fields (PRs #14–#15).
- [x] Thread the metadata type parameter through draft inputs, snapshots, ticket documents, finalized values, and profile projections without weakening type safety (PR #14).
- [x] Define venue address semantics using portable field names, including `postalCode` and an optional ISO 3166-1 country code (PR #14).
- [x] Define `displayReference` for human-readable assignments such as seats, queue numbers, zones, or boarding references (PR #14).
- [x] Integrate `@thezelijah/majik-money` for typed prices and lossless minor-unit JSON/CBOR serialization (PR #15).
- [x] Support image URL, bounded embedded binary, and Base64 representations with explicit media types and safe image validation (PR #15).
- [x] Keep metadata outside the authenticated payload, payload digest, document digest, signature envelope, and finalization attestation (PRs #12, #15–#16).
- [x] Define metadata-only replacement as a new immutable document snapshot that preserves the exact signed payload and proof bundle (PR #16).
- [x] Implement explicit metadata refresh through `MajikTicketMetadataRefreshService`; parsing, verification, serialization, and redemption never fetch automatically (Phase 7 SDK batch).
- [x] Provide `NodeMetadataRefreshProvider` through the Node-only `majik-ticket/node` entry; transport is fixed to GET over direct HTTPS/443, with DNS pinning, TLS peer checks, no environment proxy, and bounded streaming.
- [x] Bound metadata refresh HTTP responses to 25 MiB uncompressed and reject attempts to configure a larger limit; independently preserve the frozen MJKTIX V1 outer-metadata ceiling of 64 KiB after `withMetadata()` validation. Larger embedded assets use URL references.
- [x] Require each metadata origin to be authenticated for the exact ticket `authorityId`; an unsigned URL in the ticket or a different authority's trust bundle cannot authorize refresh (Phase 6 / Phase 7).
- [x] Preserve the exact original document snapshot when refresh is unavailable, untrusted, rejected, malformed, aborted, timed out, or exceeds the service response limit (Phase 7 SDK batch).
- [x] Apply refreshed values only through immutable `withMetadata()`; ticket claims, proofs, validity, usage, and authorization state remain outside the display-metadata replacement (Phase 7 SDK batch).


## Cryptography and trust

- [x] The issuance coordinator requires an authority result from an injected `TrustResolver` independent of ticket-embedded descriptors and matches it to the configured authority signer (PR #20). The concrete trust store remains an integration.
- [x] Every finalized ticket produced by the coordinator contains the mandatory authority signature (PR #20).
- [x] Every finalized ticket contains a distinct mandatory issuer signature (PR #20).
- [x] Staff signatures satisfy authenticated explicit, all-of, and K-of-N threshold policy from the resolved authority roster (PR #20).
- [x] Authority, issuer, staff, and holder purpose is bound to the same frozen canonical V1 payload via domain-separated transcripts (PRs #19–#20).
- [x] Freeze one canonical V1 issuance payload and SHA3-512 digest before signing; bind signer purpose, role, signer ID, key ID, and exact algorithms into domain-separated transcripts (PRs #19–#20).
- [x] V1 proof references and records are checked for matching role, purpose marker, signer fingerprint, and algorithm set; records cannot be reinterpreted under another role or purpose (PR #20).
- [x] Exact required algorithms are selected by ticket policy, checked against authenticated signer capabilities, bound to the issuer's envelope policy commitment, and enforced for every required signer (PR #20).
- [x] Unsupported algorithms, incomplete hybrid sets, and weaker fallback fail closed through Majik Signature's algorithm registry and exact-set verification (PR #20).
- [x] Majik Key handles / providers perform private-key operations without exporting private bytes (PR #18; signing delegated to Majik Signature V2).
- [x] Majik Signature owns V2 signing, record verification, envelope policy, sealing, signature-expiration, and MajikHash digest primitives (PR #20).
- [x] All digest-bearing fields use MajikHash with explicit algorithm identifiers; no parallel digest registry or implicit fallback exists.
- [x] Digest inputs use canonical bytes and purpose-specific domain separation.
- [x] The existing MajikKey.fingerprint format is not silently reinterpreted as MajikHash.
- [x] Consumer-side verifier recomputes canonical V1 payload bytes and SHA3-512 digest; verifies every signature record against the exact trusted public-key set (Phase 4).
- [x] Verifier validates V2 envelope policy integrity, seal, and the shared authority finalization-attestation transcript (Phase 4).
- [x] Verifier checks distinct signer / key / fingerprint / role / purpose bindings and exact hybrid algorithm requirements (Phase 4).
- [x] Verifier evaluates signed issuance, not-before, expiry, and future-dated proof timestamps under an injected clock and bounded skew policy (Phase 4).
- [x] Verifier requires authenticated status freshness, holder identity for bound tickets, and current authority-context / caller eligibility when applicable (Phase 4).
- [x] Verifier returns distinct valid, invalid, ineligible, expired, not-yet-valid, revoked, untrusted, policy-incomplete, and indeterminate outcomes (Phase 4).
- [x] Every finalized ticket has a valid Majik Signature V2 envelope seal (PR #20).
- [x] Every finalized ticket has a separate authority-signed finalization attestation (PR #20).
- [x] The attestation binds the exact sealed envelope, ticket ID, protocol/container versions, roster version/digest, policy algorithms, signer proofs, expiry, and seal values (PR #20).
- [x] Signature `validUntil` is fixed to ticket `expiresAt`; the V1 serializer and parser reject signature/attestation records whose validity does not cover ticket expiry (PR #20).
- [x] Scheduled authority-key transitions and issuer delegation are signed and validated with proof-of-possession / scoped authorization checks (Phase 6, merged PR #26).
- [ ] Operational root-compromise recovery and signer-retirement procedures / lifecycle tests remain deployment work; protected key backup is host-owned.
- [x] Embedded public keys are not trusted by themselves; issuance and consumer verification require independent authority trust and signer descriptors. Phase 6 supplies root-pinned manifest, roster, key-transition, and trust-bundle validation (merged PR #26); production root-anchor provisioning remains a host responsibility.

## Ticket validity and redemption

- [x] Every finalized ticket has a mandatory absolute expiresAt.
- [ ] Relative validity input is normalized to absolute UTC expiry before signing.
- [x] Signed issuedAt, optional notBefore, and mandatory expiresAt boundaries are checked by the consumer verifier using an injected clock.
- [x] Issuance refuses to begin, collect additional signatures, or finalize at/after expiry using an injected clock (PR #21).
- [x] Clock-skew tolerance is explicit and bounded (zero by default; maximum five minutes); future-dated signer timestamps beyond tolerance fail closed.
- [x] Single-use tickets allow one successful redemption within the configured store coordination scope (Phase 5, merged PR #25).
- [x] Limited-use tickets enforce a positive maximum redemption count within the configured store coordination scope (Phase 5, merged PR #25).
- [x] Unlimited-use tickets remain bounded by mandatory expiry and profile policy (Phase 5, merged PR #25).
- [x] Redemption state is stored outside the immutable ticket document (Phase 5, merged PR #25).
- [x] Local redemption updates are atomic within the same-host file-store boundary (Phase 5, merged PR #25).
- [x] Duplicate presentations are detected within the configured coordination scope (Phase 5, merged PR #25).
- [x] Redemption receipts are signed and bound to authority ID, ticket digest/ID, verifier, ordinal, and redemption ID (Phase 5, merged PR #25).
- [x] Offline multi-scanner limitations are explained to deployers; disconnected local ledgers do not claim global uniqueness (Phase 5, merged PR #25).
- [x] Authority-context updates are independently signed and validated through monotonic predecessor-linked revision chains (Phase 6 implementation).
- [x] Receipt reconciliation deduplicates exact signed receipts and reports conflicts instead of selecting a winner (Phase 6 implementation).
- [x] Cancellation and revocation use authenticated status/context evidence, not in-place ticket mutation (Phase 6 implementation).
- [x] Authority-context updates are monotonic, chained to the prior revision digest, and report offline freshness (Phase 6 implementation).
- [x] A rescheduled date outside the ticket's signed expiry requires a replacement ticket in V1; context updates cannot extend the signed expiry (Phase 0 decision, retained in Phase 6).
- [x] Missing, stale, invalid, revoked, or unavailable ticket-status evidence and stale trust / context are reflected in typed verification results.

## MJKTIX and CBOR serialization

- [x] `.mjktix` uses the MJKTIX format identifier (PRs #7–#9).
- [x] Normative V1 binary is one RFC 8949 core-deterministic CBOR data item (PRs #7 and #9).
- [x] JSON is secondary and cannot create an alternate signed interpretation (PR #10).
- [x] EventId and TicketId use 16-byte CBOR byte strings and canonical lowercase UUID JSON strings (PRs #7 and #9).
- [x] MajikHash CBOR / JSON representations preserve the explicit algorithm ID and digest bytes (PRs #8–#10).
- [x] Canonical payload construction is domain-separated and versioned (PR #9).
- [x] Schema-defined binary fields map to CBOR byte strings consistently (PRs #9 and #15).
- [x] Duplicate map keys and ambiguous encodings are rejected (PRs #7 and #10).
- [x] Input bytes, nesting depth, map / array size, strings, and byte strings are bounded (PRs #7 and #9).
- [x] Unknown protocol versions fail closed (PR #9).
- [x] Unknown critical fields and unsupported critical extensions fail closed (PRs #9–#10).
- [x] Parser does not retry under older or weaker semantics (PR #9).
- [x] Golden vectors cover valid and invalid documents (PRs #10–#11).
- [x] Portable fixed-byte vectors cover integer width boundaries, UTF-8 text, mixed map-key ordering, and nested values (PR #17).
- [ ] Declare and test any additional runtime targets against the same fixed-byte corpus; the package currently declares Node.js `>=22.12.0` only, so no multi-runtime support is claimed.
- [x] Fixed protocol objects use explicit schemas and reject unknown fixed fields or unsupported JavaScript object values; caller-defined extension values remain public application data and cannot be reliably classified as secrets (MJKTIX_SPEC.md §4; `test/protocol/v1/wire.test.ts`; `test/validation/untrusted-input.test.ts`).


## Offline operation and storage

- [x] Core parsing makes no network calls.
- [x] Core cryptographic verification makes no network calls; trust / status / context access uses injected adapters that must use local data for offline deployments.
- [x] Local redemption can use an injected durable storage adapter; the Node.js reference is `FileRedemptionStore`.
- [x] Storage interface defines store-first idempotency, atomic allowance checks, ordinal allocation, receipt persistence, and its explicit coordination scope.
- [x] Storage rollback / restore behavior is defined with SHA3-512 chain integrity and independently retained checkpoints; corrupt ledgers fail closed.
- [x] Scanner identity and local clock / validity checks are explicit.
- [x] Trust bundles can be serialized and provisioned offline; the root anchor is installed separately (Phase 6 implementation).
- [x] Online/local synchronization is an injected optional transport port and service, not a core network dependency (Phase 6 implementation).
- [x] Stale or missing trust / revocation data is reported as indeterminate rather than silently treated as current.

## Phase 6 — Authority trust lifecycle and synchronization

- [x] Deterministic-CBOR authority manifest, signed status/context records, and portable trust-bundle serializers/parsers.
- [x] Out-of-band root signer and X25519 authority identity pinning; bundle cannot self-authenticate its root.
- [x] Manifest predecessor links, monotonic revisions, signature verification, and independent rollback checkpoints.
- [x] Scheduled authority-key transition with proof of possession from the replacement key.
- [x] Historical roster and authority-key resolution for tickets pinned to earlier manifest revisions.
- [x] Authority-signed issuer delegation enforcement at the ticket's signed issuance time.
- [x] Cumulative immutable revocation snapshots and profile-scoped context revision chains.
- [x] Manifest/status/context freshness policy and authenticated HTTPS origin allowlists.
- [x] Majik Key authority record signing and public-key-only Majik Signature verification.
- [x] Receipt-history reconciliation with exact duplicate collapse and explicit conflict outcomes.
- [x] Transport-neutral receipt synchronization service and store port.
- [x] Complete the maintainer validation cycle and merge the consolidated Phase 6 implementation (PR #26).
- [ ] Concrete authenticated LAN/cloud transports, protected key backup/recovery workflows, and audit-retention enforcement are supplied and reviewed by each deployment.

## CLI and packaging

- [x] Register `mjktix` as the primary executable and `majik-ticket` as an alias to the same Node.js entry point.
- [x] Implement draft validation, single-invocation issue/finalize, inspect, verify, and redeem through the public `MajikTicket` facade/services rather than a parallel cryptographic implementation.
- [x] Resolve signing/receipt keys only through opaque `provider:handle` references; reject raw key bytes and secret-like command arguments.
- [x] Inspect output explicitly marks parsed claims as `unverified` and `verificationStatus: not_performed`.
- [x] Keep `verify` stateless and `redeem` stateful; redeem re-verifies and reaches the redeemer only for a `valid` result.
- [x] Persist the redemption attempt ID/timestamp in an exclusive-create attempt file before store consumption so an exact retry reuses the same attempt.
- [x] Document the versioned machine-readable JSON envelope and stable exit codes 0–3.
- [x] Add a package export/runtime smoke check for built entry points, declared Node engine floor, binary aliases, and executable shebang; run it as part of `prepublishOnly`.
- [ ] Configure and validate a production host provider module for each deployment, including authenticated trust, event/presenter context, local key handles, receipt signer, durable store, and scanner identity. This is deployment-specific and cannot be completed by the generic SDK.
- [ ] Add a host-owned anti-clone/replay policy for copied issuance-session checkpoints and verify that duplicate finalization attempts cannot silently overwrite or fork one ticket ID.
- [x] Implement persistent multi-step pending issuance for `cosign`/`finalize` using public-evidence-only session export/restore, fresh authority/roster resolution, per-record cryptographic re-verification, exclusive session locks, and atomic replacement (`src/services/issuance-coordinator.ts`; `test/services/issuance-coordinator.test.ts`; `test/cli/create-cli.test.ts`).
- [x] Implement local redemption-ledger diagnostics and snapshot export using the integrity-checked `FileRedemptionStore` API (`src/cli/create-cli.ts`).
- [x] Implement structural authority-trust bundle inspection with an explicit `trustState: unverified` result (`src/cli/create-cli.ts`).
- [ ] Implement deployment-owned authority-trust import and checkpoint advancement against independently provisioned roots; never infer trust from the bundle itself.
- [ ] Run the full typecheck/test/build/package-export validation cycle on the declared Node.js minimum (22.12.0) and each additional runtime intended for support before release.

## Unit tests — Vitest is mandatory

- [x] Model construction and immutability.
- [x] Ticket-profile validation.
- [x] UUIDv4 version / variant validation and ID preservation across parse / serialize.
- [ ] Event ID stability across rescheduling and operational-key rotation.
- [x] MajikHash algorithm-ID preservation, unsupported-algorithm rejection, and no implicit fallback (`test/identity/digests.test.ts`).
- [x] Canonical MJKTIX V1 payload domain-separation and digest golden-vector coverage (`test/protocol/v1/wire.test.ts`).
- [x] Issuance and consumer-side signed-time eligibility boundaries use injected clocks; clock-skew behavior is bounded and explicitly configured.
- [x] Usage-policy validation.
- [x] Authority / issuer / staff signer-policy tests for mandatory signatures, explicit staff, all-of groups, K-of-N alternatives, and authenticated roster failure (PR #20).
- [x] Verify signed authority-context revision chains, predecessor digests, signature failures, gaps, rollback below a ticket-pinned revision, revision regression, and forks (`test/services/authority-trust-service.test.ts`, PR #34); event schedule creation and management remain in MajikEvent.
- [x] Verify signed replacement-ticket linkage to the exact predecessor ticket ID and canonical document digest, reject predecessor substitution, and retain independent expiry-boundary coverage (`test/e2e/ticket-lifecycle.test.ts`).
- [x] Duplicate signer identity and signer-purpose substitution tests (PRs #18, #20).
- [x] Required and optional bound-holder acceptance workflow tests (PR #20).
- [x] Algorithm allowlist and downgrade tests, including exact algorithm matching (PRs #18, #20).
- [x] Signature-expiration mapping to ticket expiry (PR #20).
- [x] Envelope seal and separate authority finalization-attestation tests (PR #20).
- [x] Deterministic-CBOR round-trip tests (PR #7).
- [x] Portable deterministic-CBOR fixed-byte conformance vectors (PR #17).
- [x] JSON normalization tests, including rejection of high-confidence reusable-secret property names before interpretation (Phase 7 serialization hardening, PR #35).
- [x] Typed event metadata and custom generic-extension type tests (PR #14).
- [x] Event metadata timestamp, color, venue, display-reference, and URL validation tests (PR #15).
- [x] MajikMoney JSON/CBOR round-trip and exact minor-unit preservation tests (PR #15).
- [x] Image URL, Base64, and bounded binary metadata round-trip tests (PR #15).
- [x] Metadata-only replacement preserves canonical payload bytes, payload digest, document digest, and proof bytes (PR #16).
- [x] Metadata refresh service success, failure fallback, authenticated-origin checks, manual redirects, timeout, response-size, content-type, strict JSON, and schema tests (Phase 7 SDK batch).
- [x] Unit tests cover public-IP filtering, mixed DNS answer rejection, pinned lookup, TLS peer mismatch, no redirects, no compression, and response-size enforcement.
- [ ] Live HTTPS/DNS integration tests prove actual socket pinning, TLS hostname/certificate validation, environment-proxy bypass, DNS-rebinding resistance, abort handling, and streamed response limits. Current Node-provider tests mock DNS/HTTPS internals.
- [x] Strict version-dispatch tests.
- [x] Typed error and result tests.
- [x] MajikKey signer/authority provider integration tests cover public identity resolution, exact hybrid signatures, purpose/role separation, locked-key handling, and identity alias rejection (PR #18).
- [x] Commander routing / handler-injection tests.
- [x] Redemption ledger atomicity and concurrency tests (Phase 5 adapter suite; merged PR #25).

## Lifecycle end-to-end tests

- [x] All six built-in ticket profiles issue, finalize, serialize to deterministic CBOR, and parse back as unverified documents (`test/services/issuance-coordinator.test.ts`).

- [x] Exercise all six built-in profile draft constructors with generated UUIDv4 ticket IDs.
- [x] Exercise immutable draft defaults, all usage-policy variants, and invalid draft / profile / expiry inputs.
- [x] Exercise real hybrid authority and issuer signatures with an authenticated roster test fixture.
- [x] Exercise required staff collection, missing-proof rejection, unauthorized signer rejection, and one-use pending-handle behavior.
- [x] Exercise event-entry target-event matching through the host eligibility evaluator; a ticket for another event is ineligible and missing expected scanner event context is indeterminate (Phase 7 Batch 1, PRs #27–#28).
- [x] Exercise payload-claim substitution between tickets issued by distinct organizers / authorities; the target ticket proof bundle rejects injected claims (Phase 7 Batch 1).
- [x] Exercise bound-holder rejection for a different authenticated presenter and document that bearer ticket copies are not device-bound (Phase 7 Batch 1).
- [x] Exercise signed `expiresAt` extension tampering and rejection while retaining exact signed-expiry enforcement (Phase 7 Batch 1).
- [x] Exercise Majik Signature V2 envelope policy integrity, sealing, finalization attestation, and exact ticket-expiry binding.
- [x] Exercise successful issuance immediately before expiry and rejection at the exact `expiresAt` boundary for issue, collection, and finalization.
- [x] Exercise canonical CBOR and JSON-text round trips while preserving ticket identity and unverified parse state.
- [x] Exercise verifier façade delegation and explicit failure when no verifier implementation is configured.
- [x] Exercise redemption-store request mapping, same-ticket verification gating, duplicate/exhausted outcomes, and persistence-error mapping.
- [x] Implement and test consumer-side V1 proof verification, not-before / expiry eligibility, cached revocation status, and authority-context / caller eligibility outcomes (merged PR #22).
- [x] Implement and merge durable atomic redemption, concurrent presentation, exact replay, process reopen, receipt import, corruption, stale-lock recovery, and checkpointed restore regression coverage (Phase 5, merged PR #25).
- [x] Implement the out-of-band root trust anchor, signed manifest/roster chain, key-transition proof of possession, issuer delegation, cumulative revocation, and signed context records (Phase 6, merged PR #26).
- [x] Authenticate multiple signed authority-context revisions and predecessor-digest linkage; reject invalid signatures, revision gaps, revision rollback, and competing successors/forks (`test/services/authority-trust-service.test.ts`, PR #34).
- [x] Fail closed as incomplete when a trust bundle rolls back below the authority-context revision and digest pinned by a ticket (`test/services/authority-trust-service.test.ts`, PR #34).
- [x] Apply a newer authenticated event schedule without mutating the original signed ticket claims, `eventId`, or canonical payload digest (`test/e2e/ticket-lifecycle.test.ts`, PR #34).
- [x] Confirm a rescheduled start time beyond the ticket's original `expiresAt` does not extend validity; the ticket is expired at the original exact boundary (PR #34).
- [x] Issue a replacement with a new `ticketId`, bind its exact predecessor ID and canonical payload digest, reject predecessor ID/digest substitution, and verify the original ticket remains immutable and valid (PR #34).
- [x] Explicit metadata refresh is implemented and covered by service and Node-provider tests (PR #31; `test/services/metadata-refresh.test.ts` and `test/node/metadata-refresh-provider.test.ts`). Live network/DNS/TLS integration remains a separate open gate.
## Adversarial and security-focused tests — release gate

- [x] Run a deterministic 256-sample malformed-CBOR mutation corpus; every accepted item re-encodes byte-identically and every rejected sample fails with a typed MajikTicket error (`test/cbor/deterministic-cbor.test.ts`).
- [x] Add bounded, reproducible seeded campaigns for strict-JSON mutations and hostile profile objects, including accessor non-invocation (test/fuzzing/seeded-input-campaign.test.ts, PR #36).
- [x] Mutate exported issuance-session checkpoints across schema, timestamp, draft, envelope, proof-list, duplicate-reference, and unknown-field boundaries; reject every malformed checkpoint with a typed SDK error (PR #36).
- [x] Apply seeded single-bit mutations to signed authority trust bundles; accepted candidates must re-serialize byte-identically and rejected candidates must fail with a typed SDK error (test/protocol/v1/authority-records.test.ts, PR #36).
- [ ] Run broader multi-seed and longer-running fuzz sessions before stable release; the PR #36 campaigns are intentionally bounded and do not establish exhaustive coverage.

- [x] Reject authority-key ID substitution in the signed policy while retaining the original authority proof (`test/e2e/ticket-lifecycle.test.ts`).
- [x] Reject both a missing authority proof reference and removal of the authority signature record from the embedded envelope (`test/e2e/ticket-lifecycle.test.ts`).
- [x] Require a distinct mandatory authority proof; issuer-only proof bundles fail finalized-ticket validation (`test/e2e/ticket-lifecycle.test.ts`).
- [x] Reject an unauthorized signer / roster entry during issuance (`test/e2e/ticket-lifecycle.test.ts` and issuance-coordinator tests).
- [x] Reject reuse of the authority key ID and fingerprint to satisfy the issuer identity (`test/e2e/ticket-lifecycle.test.ts`).
- [x] Reject removal of one required algorithm from a signer proof and reject a downgraded ticket algorithm policy (`test/e2e/ticket-lifecycle.test.ts`).
- [x] Reject a changed required-algorithm set after signatures were collected (`test/e2e/ticket-lifecycle.test.ts`).
- [x] Alter a signed ticket claim while retaining the original proof bundle; verification rejects the changed canonical payload (Phase 4 E2E test).
- [x] Verify tickets from two independent organizers only within their own independently provisioned authority trust domains; a scanner without foreign-authority trust rejects that ticket as untrusted (Phase 7 Batch 1, PR #28).
- [x] Compare the signed event-entry `eventId` with the scanner's independently configured event ID; reject cross-event presentation as ineligible and fail closed as indeterminate when scanner event context is missing (Phase 7 Batch 1).
- [x] Inject another organizer's ticket ID and valid event payload into a ticket while retaining the original proof bundle; reject the modified canonical payload (Phase 7 Batch 1).
- [x] Replace one ticket's proof bundle with another organizer's proofs; reject cross-authority signer/policy substitution (Phase 7 Batch 1).
- [x] Extend signed `expiresAt` without new authority/issuer proofs; reject attempted ticket revival (Phase 7 Batch 1).
- [x] Present a holder-bound ticket with a different authenticated presenter/device fingerprint; reject as ineligible (Phase 7 Batch 1).
- [x] Explicitly demonstrate that copied bearer bytes can verify on independent offline scanners; document the limitation and need for coordinated redemption (Phase 7 Batch 1).
- [x] Reject a finalization attestation borrowed from a different ticket envelope (`test/e2e/ticket-lifecycle.test.ts`).
- [x] Run same-ledger replay and exact-retry tests against the durable adapter (Phase 5, merged PR #25).
- [x] Run concurrent redemption tests against a single/limited-use ticket (Phase 5, merged PR #25).
- [x] Run limited-use exhaustion tests against the durable adapter (Phase 5, merged PR #25).
- [x] Present before notBefore or at / after expiresAt (Phase 4 E2E boundary tests).
- [x] Reject proof timestamps when the local clock is rolled back beyond the configured skew allowance (`test/e2e/ticket-lifecycle.test.ts`).
- [x] Present against missing / stale status evidence or forked authority context fails closed (Phase 4 E2E tests).
- [x] Reject oversized, deeply nested, malformed, duplicate-key, and non-deterministic CBOR (`test/cbor/deterministic-cbor.test.ts` and `test/protocol/v1/wire.test.ts`).
- [x] Reject unsupported protocol/container versions without fallback (`test/protocol/v1/wire.test.ts`).
- [x] Reject unknown critical extensions because the current SDK has no registered application-defined critical-extension handlers; preserve supported non-critical extension versions and prove that changing the signed criticality bit changes the canonical payload digest (PR #35).
- [x] Reject high-confidence private-key, seed, mnemonic, recovery, password, reusable-token, symmetric-key, and backup property names across JSON input, extension/profile JSON values, and metadata serialization; do not claim arbitrary text-value secret detection (PR #35).
- [x] Attempt to redirect metadata refresh through untrusted origins, insecure schemes, loops, and excessive redirects; the SDK refuses untrusted destinations before fetching them (Phase 7 SDK batch).
- [x] Exercise loopback/private/link-local/multicast/reserved IP classifications and reject mixed public/private DNS results before connecting (Node provider unit tests).
- [ ] Exercise live DNS rebinding, actual socket peer mismatch, proxy-environment bypass, and transport behavior against local HTTPS integration servers.
- [x] Confirm refresh uses `withMetadata()` and preserves the existing signed ticket document fields and proofs; refreshed display metadata is not promoted to claims or status (Phase 7 SDK tests).
- [ ] Add adversarial UI/integration tests proving downstream applications do not render unsigned metadata as authoritative ticket status.
- [x] Attempt to present an EventTicket at a different event using the host-provided target event context.
- [x] Substitute valid event claims from another organizer's signed ticket into a different ticket while retaining the original proof bundle.
- [x] Attempt to extend a signed `expiresAt`; the mutated ticket is rejected.
- [x] Verify that a different authenticated holder cannot present a bound-holder ticket, while recording bearer-copy behavior as an explicit limitation.
- [x] Run corruption detection and checkpointed rollback / restore tests against the durable adapter (Phase 5, merged PR #25).
- [x] Confirm disconnected scanners cannot be represented as globally coordinated without an explicit mechanism; bearer-copy and coordination limitations are explicit in the threat model.

## Pre-release final SDK wave — planned PRs 1–6

The six PRs below are approved and sequenced. Keep every item unchecked until its implementation or review evidence is merged. Planning documents are in [merged PR #37](https://github.com/Majikah/majik-ticket/pull/37); the active sequence is maintained in [docs/PHASE_7_PLAN.md](docs/PHASE_7_PLAN.md).

- [ ] **PR 1 — Physical core relocation:** move portable domain, identity, errors, validation, CBOR, protocol, profiles, ports, and services under `src/core`; keep adapters, CLI, and Node-specific code outside core; update imports while preserving root, `./cli`, `./cbor`, and `./node` exports.
- [ ] **PR 2 — Shared pure primitives:** consolidate only genuinely repeated object inspection, JSON snapshot, timestamp, byte, and text mechanics; retain distinct validation limits, canonicalization rules, error codes, and metadata special-value cloning.
- [ ] **PR 3 — Developer utilities:** add the curated `src/core/utils/index.ts` API and `majik-ticket/utils` package export; delegate builders, parsing, serialization, and inspection to existing core services; ensure inspection reports `trustState: "unverified"` and `verificationStatus: "not_performed"`; do not claim unsupported migration/upgrade support.
- [ ] **PR 4 — Focused module simplification:** simplify large issuance, verification, authority-trust, V1 wire, storage-adapter, or CLI modules only where a cohesive responsibility or real duplication is demonstrated; preserve observable behavior and all lifecycle/security invariants.
- [ ] **PR 5 — Live HTTPS integration:** add deterministic local live-network tests for DNS pinning/rebinding, TLS hostname/certificate/peer validation, proxy-environment bypass, in-flight cancellation, manual redirect boundaries, and streamed response-size enforcement without an external internet dependency or weakened production defaults.
- [ ] **PR 6 — Documentation and final checklist reconciliation:** update README, API reference, architecture, protocol/CLI/security guides where affected, Phase 7 plan, roadmap, and complete checklist to match the merged source and actual test evidence; verify examples, package exports, links, version/runtime claims, and all remaining release blockers.

**Per-PR verification gate:** PRs 1–4 run `npm run typecheck`, `npm test`, `npm run build`, and `npm run test:package`. PR 5 also runs `npm run test:integration`. PR 6 verifies every documented claim against merged code and reruns package validation.

**Scope boundary:** completion of these six PRs is not, by itself, a security certification or stable release. Deployment-owned trust/provider integrations, root/checkpoint operations, broader fuzzing, application metadata semantics, independent security/interoperability review, and Phase 8 conformance/release decisions remain separate gates unless explicitly added to scope.

## Documentation and release

- [x] README reflects the delivered Phases 0–6 implementation, merged Phase 7 Batch 1 regression coverage (PRs #27–#28), current Phase 7 work, and explicit security limitations.
- [x] MJKTIX V1 verification and offline eligibility requirements are cross-referenced with the verifier; Phase 6 trust, status, and context record formats are documented, while ticket-amendment records remain future work.
- [x] Architecture matches actual verifier, resolver, and issuance module boundaries (merged PR #22).
- [x] Lifecycle documents the Phase 4 verification pipeline and preserves the separate redemption boundary (merged PR #22).
- [x] Threat model includes host-trust-adapter and freshness boundaries, local-clock assumptions, event isolation, holder theft, bearer-copy limits, and offline coordination boundaries.
- [x] API reference documents the V1 verification service, Phase 6 authority-trust lifecycle, result types, trust-bearing adapters, and host event / holder eligibility requirements; CLI remains phase-gated.
- [x] Canonical documentation map, package name, phase status, and internal links are consolidated across the README and technical guides.
- [x] Documentation examples use synthetic data and opaque provider key references; no private key material is shown.
- [ ] Release notes identify protocol and package versions independently.
- [x] Public documentation preserves bearer-copy and offline coordination limits and makes no anti-copy, anti-tamper, or legal-identity-verification guarantee.


## Automated regression coverage map

This map indexes the current automated suites by lifecycle and security responsibility. It records test coverage, not an independent security assessment or proof that every deployment adapter is safe.

### Lifecycle coverage

| Area | Positive coverage | Negative and boundary coverage |
| --- | --- | --- |
| Draft and profile validation | All six built-in profiles, UUIDv4 IDs, immutable snapshots, usage modes, and extensions | Invalid profile claims, expiry/not-before values, usage limits, critical fields, and malformed identifiers |
| Issuance authorization | MajikKey-backed authority and issuer proofs, authenticated roster fixtures, staff policy, and holder acceptance | Missing/unauthorized signers, stale roster, duplicate identities, consumed pending handles, and incomplete proof sets |
| Finalization | Exact algorithm policy, Majik Signature V2 envelope policy/seal, and authority finalization attestation | Invalid state, incomplete signatures, altered proof purpose/role, and envelope/attestation mismatch |
| Serialization | Deterministic V1 CBOR, JSON-text normalization, identity preservation, and fixed-byte vectors | Malformed, duplicate-key, trailing, non-deterministic, unsupported-version, and bounded-input cases in focused suites |
| Consumer verification | Canonical payload/digest rebuild, authority/issuer/staff/holder proofs, time, status, context, and eligibility | Tampered claims, invalid proofs, missing/stale trust, revoked status, invalid/forked context, and unavailable required context |
| Event isolation | Signed EventTicket event identity checked against scanner-provided target event | Different event is ineligible; absent required scanner event identity is indeterminate; ticket content cannot supply its own trusted target |
| Organizer trust isolation | Each independently provisioned organizer's ticket verifies within its own trust domain | A scanner without the other organizer's authority trust rejects the foreign ticket as untrusted |
| Cross-ticket substitution | Separate tickets are issued under distinct authorities and keys | Grafted ticket claims/ID or another ticket's proof bundle cannot be substituted while retaining a valid target proof set |
| Holder presentation | Bound-holder verification with an authenticated presenter fingerprint | A different authenticated holder fingerprint is ineligible; binding is to the key, not a physical device |
| Bearer-copy boundary | Same bearer ticket is verified by independent offline verifiers | Both stateless verifiers may validate a copied bearer ticket; this documents the absence of anti-copy/global offline uniqueness |
| Expiry | Validity at the signed boundary under an injected clock | Exact `expiresAt` is expired; extending signed expiry without replacing valid proofs is invalid |
| Redemption | Exact-ticket verification gating, atomic usage accounting, signed receipt creation, and retry behavior | Expired/mismatched verification, duplicate/exhausted usage, ID conflicts, and store failures |
| Durable ledger | Same-host concurrency, process reopen, persistence, receipt import, corruption checks, snapshot export/restore, and checkpoint validation | Corrupt state, stale/foreign locks, invalid receipt evidence, conflicting imports, and rollback/fork evidence |
| Authority trust lifecycle | Root-pinned trust bundles, signed manifests/rosters, key transitions, delegation, multi-revision status/context chains, and receipt reconciliation | Missing root/checkpoint, invalid signatures, context revision gaps/rollback/forks, unauthorized delegation, stale context, and conflicting receipt history |

### Test suite ownership

- `test/e2e/ticket-lifecycle.test.ts` covers the main issuance, finalization, consumer verification, and redemption lifecycle.
- `test/e2e/ticket-isolation.test.ts` covers independent organizer trust domains, scanner event context, cross-ticket payload/proof substitution, expiry tampering, holder binding, and bearer-copy limits.
- `test/cli/create-cli.test.ts` covers CLI service delegation, unverified inspection, verify/redeem separation, safe key-reference validation, redemption gating, unavailable multi-step operations, and machine-readable outcomes.
- `test/services/metadata-refresh.test.ts` covers explicit refresh success, authority-scoped origin checks, redirect revalidation, loops/limits, timeout/cancellation, strict JSON, response-size/content-type checks, reserved claim-key rejection, schema rejection, and original-snapshot fallback.
- `test/node/metadata-refresh-provider.test.ts` covers public-IP classification, mixed DNS answer rejection, the pinned lookup callback, bodyless fixed GET options, rejection of POST/PUT/PATCH/DELETE/HEAD/OPTIONS/CONNECT before DNS, peer-address mismatch, manual redirects, compression rejection, and response-size bounds. These tests mock the network stack; live DNS/TLS/socket integration remains a separate gate.
- `test/services/authority-trust-service.test.ts` covers authority-context signatures, predecessor-digest linkage, effective successor resolution, revision gaps, rollback below a ticket-pinned revision, revision regression, and competing forks.
- `test/validation/untrusted-input.test.ts`, `test/protocol/v1/json.test.ts`, and `test/protocol/v1/wire.test.ts` cover secret-bearing property-name rejection, critical-extension fail-closed behavior, and criticality binding in canonical payload bytes/digests.
- `test/e2e/ticket-lifecycle.test.ts` covers rescheduling without signed-claim or `eventId` mutation, the original `expiresAt` boundary, and immutable replacement tickets with exact predecessor ID/digest binding.
- Focused unit/service suites cover authority records, codecs, provider/resolver behavior, local redemption storage, receipt reconciliation, validation, and parser limits.
- `test/fuzzing/seeded-input-campaign.test.ts`, `test/services/issuance-coordinator.test.ts`, and `test/protocol/v1/authority-records.test.ts` cover bounded seeded JSON/object, issuance-session, and authority-bundle mutation campaigns (PR #36).

The Phase 7 security PRs (#27 and #28) intentionally added overlapping adversarial coverage through the lifecycle and dedicated isolation suites. Keep the scenarios complementary: add new cases to the most appropriate existing suite rather than creating another parallel suite for the same behavior.

### Boundaries not established by these tests

1. **Real-world identity:** a holder fingerprint is only as trustworthy as the host's authentication of the presenter.
2. **Physical-device identity:** a holder key may be used on multiple devices or cloned; holder binding is not hardware attestation.
3. **Global offline single-use:** disconnected scanners with separate ledgers cannot coordinate a global count.
4. **Deployment trust:** tests use generated fixtures; production deployments must provision and protect roots, checkpoints, clocks, resolver stores, operator keys, and transport.
5. **Application semantics:** MajikTicket signs generic profile claims; a host evaluator must interpret gate, route, venue, queue, and event context correctly.
6. **Operational integrations:** initial CLI workflows, opt-in metadata-refresh service, and bundled Node pinned HTTPS provider are implemented. Live network/DNS/TLS/rebinding integration tests and non-Node custom providers remain Phase 7 deployment/release work.
7. **Authority-context rollback:** the service detects a missing ticket-pinned successor, but cannot detect replacement with an older still-fresh bundle when no ticket pins that missing revision. The owning integration must retain a monotonic context checkpoint independently.

### Running the suites

```sh
npm run typecheck
npm test
npm run build
```

For a focused Phase 7 regression run:

```sh
npm test -- --run test/e2e/ticket-lifecycle.test.ts test/e2e/ticket-isolation.test.ts
```
