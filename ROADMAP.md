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

**Status:** In progress.

**Batch 1 merged:** [PR #27](https://github.com/Majikah/majik-ticket/pull/27) and [PR #28](https://github.com/Majikah/majik-ticket/pull/28), both merged on December 23, 2026. The regression coverage includes:

- Cross-event presentation using scanner-supplied expected event context, with missing required context reported as indeterminate.
- Independent organizer trust domains; a scanner without the other organizer's trust rejects that organizer's ticket.
- Cross-ticket and cross-owner payload/proof substitution.
- Bound-holder presentation with the wrong authenticated presenter fingerprint.
- Exact signed-expiry enforcement and rejection of expiry-tampering attempts.
- The bearer-copy boundary across disconnected, stateless offline verifiers.

**Remaining work:**

- Implement production CLI handlers through the shared SDK services, safe local key/provider selection, diagnostics, and stable machine-readable output.
- Implement opt-in metadata refresh with trusted-origin, redirect, DNS/IP, timeout, response-size, media-type, and schema protections; preserve cached metadata on failure.
- Add malformed-input fuzzing and the remaining signer-substitution, downgrade, manipulated-clock, replay, and stale-revocation scenarios.
- Expand profile-specific lifecycle tests and review dependency, package, runtime, and compatibility behavior.
- Complete operational documentation and release-security review.

See [Phase 7 plan](docs/PHASE_7_PLAN.md) and [E2E test matrix](docs/E2E_TEST_MATRIX.md). Merging a regression test suite does not by itself establish an independent security audit or full protocol conformance.

## Phase 8 — Stable release and future extensions

**Status:** Not started.

- Freeze MJKTIX V1 after specification review, complete conformance vectors, and independent interoperability review.
- Freeze public TypeScript exports, error codes, package exports, CLI behavior, and compatibility commitments.
- Complete API, protocol, CLI, security, and integration documentation.
- Verify package contents, installation behavior, and supported runtime claims.
- Publish migration/compatibility guidance and complete a release security review.
- Tag and publish a stable release.

**Exit:** the protocol is frozen, documented, interoperable, packaged, and supported under an explicit compatibility policy.
