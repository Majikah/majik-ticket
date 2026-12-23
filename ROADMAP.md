# MajikTicket Roadmap

This roadmap is the phase-level status view. Detailed implementation and release gates live in [CHECKLIST.md](CHECKLIST.md); accepted decisions and delivery context live in [docs/IMPLEMENTATION_HISTORY.md](docs/IMPLEMENTATION_HISTORY.md). The normative protocol reference is [MJKTIX_SPEC.md](MJKTIX_SPEC.md).

## Phase 0 — Repository and design foundation

**Status:** Complete.

Accepted the product scope, role model, event composition boundary, identifier and hashing conventions, ticket lifecycle, offline constraints, threat model, and CBOR-first protocol direction. Delivered through PRs [#1](https://github.com/Majikah/majik-ticket/pull/1)–[#4](https://github.com/Majikah/majik-ticket/pull/4).

## Phase 1 — Domain model and API contracts

**Status:** Complete.

Delivered the typed domain model, profile projections, injected provider/resolver ports, stable errors and result models, package scaffold, and Commander routing shell in [PR #5](https://github.com/Majikah/majik-ticket/pull/5).

## Phase 2 — MJKTIX V1 schema and deterministic CBOR

**Status:** Delivered; V1 is not frozen.

Delivered the V1 schema and deterministic-CBOR codec, strict parser/dispatcher, JSON normalization, digest and profile vectors, typed display metadata, immutable metadata replacement, parser limits, and portable fixed-byte vectors through PRs #6–#17. The declared and maintainer-validated runtime is Node.js `>=22.12.0`. MJKTIX V1 remains an implementation candidate until the specification and release conformance gates are frozen.

## Phase 3 — Ticket authority and multi-party issuance

**Status:** Complete.

Delivered Majik Key-backed signing integration, immutable issuance snapshots, mandatory authority and issuer proofs, policy-controlled staff/holder proof collection, envelope integrity, and the separate authority finalization attestation through PRs #18–#20.

## Phase 4 — Offline verification and eligibility

**Status:** Complete.

Delivered the consumer-side V1 verification service and lifecycle regression coverage in [PR #22](https://github.com/Majikah/majik-ticket/pull/22). Verification uses independent host-provided trust, roster, status, holder, authority-context, clock, and eligibility inputs. The verifier itself does not fetch network data.

## Phase 5 — Durable offline redemption

**Status:** Complete.

Delivered the durable same-host reference file store, atomic usage accounting, signed redemption receipts, idempotent retry, receipt import/export, integrity checks, and checkpoint-aware restore in [PR #25](https://github.com/Majikah/majik-ticket/pull/25). Guarantees remain limited to the store's coordination boundary.

## Phase 6 — Authority trust lifecycle and optional synchronization

**Status:** Complete.

Delivered root-pinned trust bundles, signed manifests and rosters, key transitions, issuer delegation, cumulative status/revocation snapshots, authority-context revision chains, and transport-neutral receipt reconciliation/synchronization in [PR #26](https://github.com/Majikah/majik-ticket/pull/26). Deployments still own root-anchor/checkpoint provisioning, protected key backup, authenticated transport, and retention enforcement.

## Phase 7 — CLI, integrations, and adversarial hardening

**Status:** In progress — pre-release final SDK wave planned (PRs 1–6).

**Batch 1 — merged:** [PR #27](https://github.com/Majikah/majik-ticket/pull/27) and [PR #28](https://github.com/Majikah/majik-ticket/pull/28) add event/organizer isolation, cross-ticket substitution, holder mismatch, exact expiry, missing scanner event-context, and bearer-copy regression coverage.

**Initial CLI batch — merged in PR #30:** Implements draft validation, one-invocation issue/finalize, explicitly unverified inspect, service-backed verify, and verify-then-redeem through the same `MajikTicket` facade used by TypeScript clients. It adds a local host-provider contract, opaque `provider:handle` key references, stable JSON/exit-code behavior, a persistent redemption-attempt file for exact retries, and a package export/runtime smoke check wired into `prepublishOnly`.

**Metadata refresh — merged in PR #31:** Adds an explicit caller-invoked `MajikTicketMetadataRefreshService` and the Node-only `NodeMetadataRefreshProvider`. The bundled transport is fixed to GET over direct HTTPS/443, validates all DNS answers, pins the selected address, checks the TLS peer, disables environment proxies, refuses compression/query strings, and bounds streamed responses. Service and mocked-transport tests are included; live HTTPS/DNS-rebinding integration tests remain open.

**Consolidated implementation — merged in PR #33:** Adds JSON-safe pending-session export/restore with current trust re-resolution and per-record signature re-verification; operational `issue --pending-file`, `cosign`, and `finalize`; same-host session locking and atomic replacement; built-in local ledger inspect/export; structural authority-bundle inspection that explicitly reports unverified trust; all-six-profile issue/finalize/CBOR round-trip coverage; and a bounded deterministic malformed-CBOR mutation corpus.

**Authority-context and replacement lifecycle validation — PR #34:** Adds signed multi-revision context-chain tests for predecessor-digest linkage, invalid signatures, gaps, rollback below a ticket-pinned revision, revision regression, and forks. End-to-end coverage verifies that a newer authenticated schedule applies without mutating signed claims or `eventId`, cannot extend the original `expiresAt`, and that replacement tickets use a new ID while binding the exact predecessor and leaving it immutable.

**Adversarial serialization — PR #35:** Makes unknown critical application-defined extensions fail closed because the SDK has no registered handlers, confirms that extension criticality is bound into the canonical signed payload digest, and rejects high-confidence reusable-secret property names across JSON parsing, extension/profile data, and metadata serialization. Arbitrary text values are not scanned or claimed to be secret-detected.

**Bounded seeded adversarial campaigns — PR #36:** Adds reproducible, fixed-seed tests for strict-JSON mutations, hostile JavaScript object shapes, malformed issuance-session checkpoints, and single-bit mutations of signed authority trust bundles. Accepted mutated trust bundles must round-trip byte-identically; rejected candidates must fail through typed SDK errors. The campaigns are deliberately bounded and are not exhaustive fuzzing or a security audit.

**Pre-release final SDK wave — planned:** The approved six-PR sequence is tracked in [the Phase 7 plan](docs/PHASE_7_PLAN.md) and designed in merged [PR #37](https://github.com/Majikah/majik-ticket/pull/37).

| PR | Scope |
| --- | --- |
| 1 | Physical `src/core` relocation, dependency rewrites, and import compatibility |
| 2 | Shared pure primitives and DRY consolidation |
| 3 | Public `src/core/utils` API, package export, and developer conveniences |
| 4 | Justified simplification of oversized services and protocol modules |
| 5 | Live HTTPS integration and security testing |
| 6 | Documentation, API reference, architecture, and complete checklist updates |

The order is sequential: PR 1 establishes the target paths, PRs 2–4 build on the consolidated core, PR 5 validates the real Node transport, and PR 6 reconciles documentation with merged evidence. This wave does not make deployment-owned integrations or Phase 8 stable-release gates complete.

**Remaining work:**

- Provide and validate production host-provider modules for actual deployments, including local key resolution, independent root/checkpoint provisioning, authenticated scanner/event/holder context, durable redemption store, receipt signing, and scanner identity.
- Provide an independently retained monotonic checkpoint for authority-context chains; a ticket-pinned missing successor is detected as incomplete, but rollback of an unpinned latest context cannot be detected from a self-contained older bundle alone.
- Implement authority-trust import/export and checkpoint advancement against deployment-owned roots. Structural bundle inspection is implemented but does not authenticate trust.
- Add live HTTPS integration tests for DNS pinning/rebinding, TLS hostname and peer validation, environment-proxy bypass, cancellation, redirect boundaries, and streamed response limits; retain equivalent requirements for any custom non-Node provider.
- Keep metadata allowlisted origins dedicated to safe read-only JSON resources; the current manifest model is origin-scoped rather than path-scoped.
- Extend the initial bounded campaigns from PR #36 with broader multi-seed and longer-running fuzz sessions before release; prioritize deeper Unicode/JSON grammar cases, additional hostile proxy/object shapes, nested checkpoint mutations, and authority-record sequence mutations.
- Extend profile-specific adversarial and application-eligibility tests beyond the common all-profile issue/finalize/serialization round trips.
- Run typecheck, the full Vitest suite, build, and package-export smoke tests on Node.js 22.12.0; review package contents, dependencies, and any additional claimed runtime compatibility. These are maintainer-run checks; no CI workflow is planned.
- Complete deployment operational guidance, root/key recovery and retention reviews, independent security/interoperability review, and release hardening.

See [Phase 7 plan](docs/PHASE_7_PLAN.md), [CLI guide](docs/CLI.md), and the [automated regression coverage map](CHECKLIST.md#automated-regression-coverage-map). Implemented command routing and regression tests do not by themselves establish an independent security audit or full protocol conformance.

## Phase 8 — Stable release and future extensions

**Status:** Not started.

- Freeze MJKTIX V1 after specification review, complete conformance vectors, and independent interoperability review.
- Freeze public TypeScript exports, error codes, package exports, CLI behavior, and compatibility commitments.
- Complete API, protocol, CLI, security, and integration documentation.
- Verify package contents, installation behavior, and supported runtime claims.
- Publish migration/compatibility guidance and complete a release security review.
- Tag and publish a stable release.

**Exit:** the protocol is frozen, documented, interoperable, packaged, and supported under an explicit compatibility policy.
