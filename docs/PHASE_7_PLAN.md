# Phase 7 — CLI, Integrations, and Adversarial Hardening

**Status:** In progress. Batch 1 security-boundary tests were merged in [PR #27](https://github.com/Majikah/majik-ticket/pull/27) and [PR #28](https://github.com/Majikah/majik-ticket/pull/28). The initial SDK-backed CLI workflows and package smoke-test gate were merged in [PR #30](https://github.com/Majikah/majik-ticket/pull/30). The explicit metadata-refresh service and Node-only pinned HTTPS GET transport were merged in [PR #31](https://github.com/Majikah/majik-ticket/pull/31). The consolidated Phase 7 implementation adds resumable multi-party issuance sessions, operational `cosign`/`finalize`, built-in ledger inspection/export, structural trust-bundle inspection, all-profile lifecycle round-trips, a bounded malformed-CBOR mutation corpus, signer/algorithm/attestation/clock adversarial tests, and signed replacement-ticket predecessor linkage. Live DNS/TLS/rebinding integration, production provider configuration, authority-trust import/export against independent roots/checkpoints, bounded seeded adversarial campaigns were added in PR #36; broader fuzzing, live network integration, and release validation remain open.

## 1. Goal

Operationalize the shared MajikTicket API, validate realistic misuse, and complete the integration and security gates required before a stable release. Every operational workflow must call the same library services as the TypeScript API.

## 2. Batch 1 — merged security-boundary coverage

The lifecycle and isolation suites cover independent organizer trust domains, scanner-supplied event identity, missing scanner context as indeterminate, cross-ticket claim/proof substitution, authenticated holder-key mismatch, exact expiry, expiry tampering, and the bearer-copy limitation.

See the [automated regression coverage map](../CHECKLIST.md#automated-regression-coverage-map) for suite ownership and current test coverage.

## 3. Batch 2 — initial CLI service workflows and package gate

The CLI is a Node.js presentation adapter over the existing `MajikTicket` facade. It does not implement a second signing, verification, or redemption stack.

Implemented workflows:

- **Draft validation:** strict JSON input and `MajikTicket.createDraft()` validation.
- **Single-invocation issuance:** create a draft, call the configured issuer, finalize when every mandatory proof is already available to the configured provider, serialize, and exclusively create the output file.
- **Inspection:** parse CBOR or strict JSON and explicitly return `trustState: "unverified"` and `verificationStatus: "not_performed"`.
- **Verification:** call `MajikTicket.verifier.verify()` using the host provider's authenticated scanner/event/holder context.
- **Redemption:** re-verify first, require a valid result and configured redeemer/scanner identity, persist or reuse a stable attempt file, then call `MajikTicket.redeemer.redeem()`.
- **Host-provider contract:** load a local ESM module from `MAJIK_TICKET_CLI_PROVIDER`. It resolves opaque key references through a local protected key provider and supplies independently authenticated verification context.
- **Safe key-reference syntax:** CLI key options accept opaque `provider:handle` references only; raw private keys, seeds, mnemonics, recovery phrases, and passphrases are not command arguments.
- **Output contract:** a versioned `MJKTIX-CLI-RESULT` JSON envelope and stable exit codes 0–3.
- **Package verification:** `npm run test:package` builds and checks declared export targets, Node engine floor, binary alias mapping, and CLI shebang. `prepublishOnly` invokes typecheck, Vitest, and this package check.

The package still requires deployment-owned provider configuration. The code does not provision actual authority roots or scanner context for an operator.

### Session and CLI security boundaries

- The coordinator still represents an active in-memory handle with a private `WeakMap`, but it now exports a separate `MJKTIX-ISSUANCE-SESSION` checkpoint. The checkpoint contains only the validated draft, the unsealed public Majik Signature envelope, and signer-proof references. It never serializes MajikKey instances, private keys, seeds, mnemonics, passphrases, or provider handles.
- `restorePending()` treats the checkpoint as untrusted input. It validates exact session/draft fields, rebuilds the original issuance snapshot using the frozen `issuedAt`, re-resolves the ticket authority and exact roster from the configured trust resolvers, compares signer identities and algorithm policy, and cryptographically re-verifies every stored signature before returning a new one-use handle.
- The CLI uses an exclusive same-path lock for `cosign` and `finalize`, writes updated sessions through same-directory temporary files and atomic replacement, and creates the final ticket exclusively before removing the session. This is a local-filesystem workflow, not a multi-host/distributed lock service. A session file is copyable; cloned checkpoints can be restored independently and may attempt to finalize the same ticket ID. Deployments must preserve one authoritative session location and enforce ticket-ID uniqueness in their issuance store. Stale session lock files are not reclaimed automatically; confirm that the owner process is absent before manual removal.
- `ledger inspect` and `ledger export` are built-in and operate through the integrity-checking `FileRedemptionStore` API. `authority trust inspect` performs structural parsing only and returns `trustState: "unverified"`; it does not authenticate a bundle's root, revision chain, or checkpoint. Authority-trust import remains deployment-owned because it requires an independently provisioned root and monotonic checkpoint.
- The package smoke test validates the runtime on which it is executed against the declared engine floor and checks built exports; maintainers must run it on Node.js 22.12.0 and any additional runtime they intend to claim before release.

## 4. Batch 3 — explicit metadata refresh service

The SDK exports `MajikTicketMetadataRefreshService` for explicit refresh and `NodeMetadataRefreshProvider` through the Node-only `majik-ticket/node` entry. The service calls the authority-trust resolver with the ticket's exact `authorityId` for the initial URL and every redirect, requires HTTPS, bounds redirects/deadline/response size, parses strict JSON, rejects claim-shaped response keys, and validates the result through `withMetadata()`. Any failure returns the original document unchanged. Parsing, serialization, verification, and redemption never invoke refresh automatically.

The bundled Node provider sends a bodyless GET only to HTTPS port 443, rejects queries and unsafe URL components, resolves all DNS answers, rejects the full host if any answer is not public, pins the selected public address in the socket lookup, verifies the TLS certificate/hostname and connected peer, uses an isolated no-proxy Agent, refuses compressed responses, enforces a streamed byte ceiling, and returns redirects without following them. A custom provider for another runtime is trusted application code and must implement equivalent controls; the interface is not a sandbox.

## 5. Batch 4 — resumable issuance and CLI diagnostics

The consolidated implementation adds a JSON-safe issuance-session boundary to the public issuer API:

- `exportPending()` snapshots the validated draft, frozen issuance time, unsealed Majik Signature V2 envelope, and exact signer-reference metadata.
- `restorePending()` validates the session schema and exact fields; reconstructs the draft and original issuance snapshot; resolves current authority trust and the ticket-pinned roster again; checks each signer ID, key ID, fingerprint, role, purpose, and exact algorithm set; and verifies every saved signature record against the reconstructed purpose-specific transcript.
- A restored workflow returns a fresh one-use `PendingTicket` handle. Old in-memory handles remain process-local and cannot be reused after collection or finalization.
- The CLI can persist a pending session with `issue --pending-file`, collect one additional proof through `cosign <pending-file> --signer-id ... --signer-key-ref ...`, and finalize through `finalize <pending-file> --authority-key-ref ... --output ...`.
- Session read/modify/write is protected by a same-host exclusive lock. Checkpoints are atomically replaced; final ticket output uses exclusive creation; the checkpoint is removed only after output serialization and creation succeed.
- The CLI now includes built-in `ledger inspect` / `ledger export` and structural `authority trust inspect`. Trust inspection is explicitly unverified; trust import and checkpoint advancement still need a deployment-owned root-provisioning policy.
- The regression suite now exercises issue/finalize/CBOR round trips for all six built-in profiles and a deterministic malformed-CBOR mutation corpus.

## 6. Batch 5 — signed context amendments and replacement lifecycle

PR #34 adds regression coverage around the existing Phase 6 authority-context chain and the existing ticket supersession reference. It does not introduce a mutable ticket-amendment API or change MajikEvent schedule-management behavior.

- `AuthorityTrustService` authenticates multiple context revisions and their exact predecessor digests, then resolves the newest effective revision for a ticket pinned to an earlier valid revision.
- Invalid authority-context signatures, revision gaps, revision regression, and competing successors are rejected. A bundle missing the revision/digest pinned by a ticket returns an incomplete resolution rather than silently falling back. The context-chain service does not own an external monotonic checkpoint: rollback to an older but still-fresh bundle cannot be detected when no ticket pins the missing successor. The owning integration must retain and enforce a context checkpoint independently.
- End-to-end verification consumes a newer authenticated event schedule while preserving the ticket's original signed profile claims, `eventId`, authority-context reference, and canonical payload digest.
- A rescheduled event whose new start is beyond the ticket's signed `expiresAt` remains subject to the original exact expiry boundary.
- Replacement issuance produces a distinct ticket ID, signs the exact predecessor ticket ID and canonical payload digest, rejects predecessor ID/digest substitution, and leaves the original ticket snapshot verifiable and unchanged.

The test ownership remains split at the MajikTicket integration boundary: authority-record chain validation lives in `test/services/authority-trust-service.test.ts`; schedule application, expiry, and replacement behavior live in `test/e2e/ticket-lifecycle.test.ts`. MajikEvent continues to own event creation and schedule management.

## 7. Batch 6 — adversarial serialization

PR #35 hardens the generic V1 serialization boundary without introducing a speculative extension-handler registry:

- The current SDK has no application-defined critical-extension handlers. It now rejects every extension marked `critical: true` with a typed unsupported-extension error. Non-critical extension schema-version round trips remain covered.
- The extension criticality bit is part of the canonical signed payload; deterministic regression coverage proves that changing it changes the encoded payload and SHA3-512 digest. An attacker cannot downgrade criticality while preserving the original signed payload digest.
- A shared, case/separator-insensitive property-name guard rejects high-confidence secret-bearing names in JSON object snapshots, generic extension/profile JSON values, CBOR profile-data conversion, and metadata serialization. Coverage includes private/secret keys, seeds, mnemonic/recovery phrases, passwords/passphrases, reusable credentials/tokens, symmetric keys, and backup/export names.
- The guard is deliberately name-based. It does not inspect arbitrary text values or claim to detect secrets embedded in prose, labels, encoded opaque blobs, or application-defined value formats.

The focused regression suites are `test/validation/untrusted-input.test.ts`, `test/protocol/v1/json.test.ts`, and `test/protocol/v1/wire.test.ts`.

## 8. Remaining Phase 7 work

### Bounded seeded mutation campaigns — PR #36

PR #36 adds fixed-seed, test-only mutation campaigns with explicit sample bounds:

- Strict JSON: 256 generated/mutated candidates in addition to valid seed examples. Accepted values must remain safe to snapshot; parser/snapshot rejection must use typed SDK errors.
- Hostile JavaScript objects: 96 generated cases spanning accessors, symbols, sparse arrays, cycles, non-enumerable properties, and custom prototypes. Accessor-backed values must not be invoked.
- Issuance sessions: 40 reproducibly selected mutations across schema/version, timestamps, draft, signature envelope, proof-list shape/count, duplicate references, and unexpected properties. Restoration must reject malformed checkpoints with typed errors.
- Authority trust bundles: 128 single-bit mutations of a canonical bundle. Accepted candidates must serialize back to the exact candidate bytes; rejected candidates must fail through typed SDK errors.

The shared PRNG is test-only and non-cryptographic. These tests exercise parsing, canonicalization, and restoration boundaries; they do not authenticate mutated signatures, constitute exhaustive fuzzing, or replace independent security review. The existing deterministic malformed-CBOR corpus remains in place.

### Deployment provider and remaining CLI operations

- Supply and review production host-provider modules for local key resolution, trust/root provisioning, status/context resolvers, authenticated event and holder presentation context, receipt signing, durable store, and scanner identity.
- Implement deployment-owned authority-trust import/export and checkpoint advancement against independently provisioned roots. Ledger inspection/export and structural trust-bundle inspection are implemented; structural inspection must never be treated as authentication.
- Persist and enforce an independently provisioned monotonic authority-context checkpoint to detect rollback even when the currently presented ticket does not pin the missing successor.

### Metadata refresh

- Add live HTTPS/DNS integration tests for actual DNS pinning and rebinding resistance, TLS hostname/certificate validation, connected-peer checks, environment-proxy bypass, cancellation, redirect boundaries, and streamed response limits (planned as PR 5 in the pre-release final SDK wave above).
- Keep allowlisted origins dedicated to safe read-only JSON metadata; the current authority manifest allowlist is origin-scoped, not path-scoped.
- Keep refresh separate from parse, verify, and redeem. Refreshed display data must never change signed claims or authorization decisions.

### Security and integration hardening

- Complete maintainer-run typecheck, full test suite, build, and package checks on Node.js 22.12.0. No CI workflows are included in this Phase 7 workstream.
- The lifecycle suite rejects authority-key substitution, missing authority proofs, issuer-only acceptance, same-key signer reuse, hybrid-algorithm downgrade/policy mutation, foreign-ticket finalization-attestation substitution, local-clock rollback beyond skew, and replacement-predecessor substitution. PR #34 adds authority-context signature, predecessor-link, gap, rollback, and fork coverage plus immutable replacement lifecycle checks. PR #35 adds critical-extension fail-closed and secret-bearing property-name serialization regressions. PR #36 adds bounded seeded campaigns for JSON, hostile objects, issuance checkpoints, and authority bundles. Existing redemption/verifier suites cover exact replay and stale/missing status; downstream unsigned-metadata UI semantics remain an application-integration concern.
- The current regression suite issues, finalizes, and CBOR-round-trips all six built-in profiles. Continue with profile-specific adversarial and application-eligibility cases, not just common issuance flows.
- Review dependency health, package contents, exports, the declared runtime minimum, and any additional runtime compatibility claims.
- Publish operational guidance for root provisioning, key backup/recovery, checkpoint protection, authenticated transport, and retention.

### Pre-release final SDK wave — planned PRs 1–6

The maintainer-approved final SDK engineering wave is organized into six independently reviewable PRs. The detailed designs and implementation plans are recorded in the merged planning PR [#37](https://github.com/Majikah/majik-ticket/pull/37).

| PR | Scope | Dependency / completion gate |
| --- | --- | --- |
| 1 | Physical `src/core` relocation, dependency rewrites, and import compatibility | First; preserve root, CLI, CBOR, and Node package entry points. |
| 2 | Shared pure primitives and DRY consolidation | After PR 1; preserve each existing validation, protocol, and error contract. |
| 3 | Public `src/core/utils` API, `majik-ticket/utils` package export, and developer convenience functions | After PRs 1–2; delegate to existing SDK services and keep inspection explicitly unverified. |
| 4 | Simplification of oversized services and protocol modules where justified | After PRs 1–3; extract only cohesive responsibilities or proven duplication, with no behavior change. |
| 5 | Live HTTPS integration and security testing | After the core refactor; exercise real local sockets/TLS and streaming without weakening production transport defaults. |
| 6 | Documentation, API reference, architecture, and complete checklist updates | Final; document the implemented result and evidence from PRs 1–5, not planned behavior. |

The sequence is deliberate: relocate the portable core before extracting shared primitives; build the convenience API on the consolidated implementation; simplify the large modules only after shared behavior is centralized; then validate the Node transport against live local infrastructure; finally reconcile all documentation and release checklists against the merged code.

#### Per-PR validation

- PRs 1–4: `npm run typecheck`, `npm test`, `npm run build`, and `npm run test:package`.
- PR 5: the same commands plus `npm run test:integration`; the live suite must cover DNS pinning/rebinding, TLS hostname/certificate/peer checks, proxy bypass, cancellation, redirect boundaries, and streamed response limits.
- PR 6: verify documentation links, package paths, code examples, architecture diagrams, and every checklist status against the merged implementation. Re-run the package validation commands after documentation/API-reference changes.

The package engine remains Node.js `>=22.12.0`. Because Node's `https.Agent({ proxyEnv })` support begins in `22.21.0`, the proxy-environment behavior assertion runs on Node.js `22.21.0` or newer without raising the package engine floor.

#### Scope boundary and remaining release gates

This six-PR wave closes the planned SDK-internal organization, developer-experience, maintainability, and bundled Node transport-integration work. It does **not** by itself establish stable-release readiness or complete deployment-owned Phase 7 work.

The following remain separately tracked release/deployment gates unless a later approved scope explicitly brings them into this wave:

- Production host-provider modules and deployment-specific local key, signer, trust, status, holder, scanner, and durable-store integrations.
- Root-pinned authority-trust import/export and checkpoint advancement against independently provisioned roots, including an independently retained monotonic authority-context checkpoint.
- Broader multi-seed/long-running fuzz campaigns and additional profile-specific adversarial/application-eligibility coverage.
- Downstream application tests for how unsigned display metadata is presented.
- Deployment operational procedures for root provisioning, key backup/recovery, checkpoint protection, authenticated transport, and audit retention.
- Independent security and interoperability review, V1 conformance decisions, and the separate Phase 8 stable-release gates.

No item is marked complete by this plan. Each checklist item is checked only after the relevant implementation or review evidence is merged.

## 9. Security invariants

- A signed `eventId` does not identify the event a scanner is currently serving. The scanner supplies an expected event from trusted configuration.
- Required but unavailable event, holder, trust, status, or authority-context evidence is indeterminate and blocks admission.
- Bound-holder binding is to an authenticated holder key, not a physical device.
- Bearer ticket bytes remain copyable. Global single-use across disconnected independent ledgers is not promised.
- `expiresAt` is immutable signed business validity. An authority-context update cannot extend it; V1 uses replacement tickets when a longer entitlement is required.
- No ticket-embedded public key, unsigned metadata URL, or caller-controlled context may establish its own trust.

## 10. Exit criteria

Phase 7 is complete when production provider integrations and required CLI operations are implemented, metadata refresh has the required network safeguards, adversarial and profile coverage is complete, packaging/runtime behavior is reviewed, operational guidance is published, and all maintainer validation gates pass.

Phase 7 completion is not a security certification. Phase 8 separately freezes protocol/API compatibility, completes conformance and interoperability review, and publishes a stable release.
