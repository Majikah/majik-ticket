# MajikTicket Core Consolidation and Developer Utilities Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** MajikTicket Core Consolidation and Developer Utilities.
**Architecture:** Physically relocate the portable SDK engine into src/core, then extract proven shared primitives and build a curated utils API that delegates to the existing factory, protocol dispatcher, and V1 canonical payload functions.
**Tech Stack:** TypeScript 6, Node.js >=22.12.0, NodeNext, Vitest 5, existing MajikTicket dependencies.
**Spec:** docs/superpowers/specs/2026-12-23-majikticket-core-consolidation-design.md

## Global Constraints

- Preserve all existing ticket features, protocol behavior, cryptographic requirements, error semantics, and security boundaries.
- MJKTIX V1 canonical CBOR and JSON compatibility must not change.
- Core must not import adapters, CLI, Node-only modules, or runtime-specific dependencies.
- Shared behavior must have one authoritative implementation; utility APIs must delegate rather than duplicate.
- Preserve root and existing `./cli`, `./cbor`, and `./node` package entry points.
- New `./utils` export targets must be exactly `./dist/core/utils/index.d.ts` and `./dist/core/utils/index.js` for types/import/default.
- Public inspection must state that verification was not performed and the document remains unverified.
- Do not add pretend migration/upgrade support while only MJKTIX V1 is implemented.
- Node HTTPS production security defaults must not be weakened to make local integration tests possible.

## Review Focus

- Import-cycle and package-boundary regressions caused by moving domain/protocol/services into core.
- Different canonical timestamp precision rules accidentally collapsed during DRY extraction.
- Metadata cloning losing its special handling for `MajikMoney` or mutable `Uint8Array` values.
- Root/CLI/Node/CBOR imports or declaration outputs broken by changed source paths.
- Inspection results implying authenticity or current eligibility when only structural parsing has occurred.

---

## Planned PR sequence

### PR 1: Physical core consolidation

**Files:**
- Move: `src/domain/**` to `src/core/domain/**`
- Move: `src/identity/**` to `src/core/identity/**`
- Move: `src/errors/**` to `src/core/errors/**`
- Move: `src/validation/**` to `src/core/validation/**`
- Move: `src/cbor/**` to `src/core/cbor/**`
- Move: `src/protocol/**` to `src/core/protocol/**`
- Move: `src/profiles/**` to `src/core/profiles/**`
- Move: `src/ports/**` to `src/core/ports/**`
- Move: `src/services/**` to `src/core/services/**`
- Move: `src/majik-ticket.ts` to `src/core/majik-ticket.ts`
- Create: `src/core/index.ts`
- Modify: `src/index.ts`, `src/cli/**`, `src/adapters/**`, `src/node/**`, `package.json`, all affected `test/**` imports.

**Interfaces:**
- Core exports the current portable API, excluding adapters and runtime entry points.
- Root `src/index.ts` continues to expose the same existing root exports.
- `src/node/index.ts` and `src/cli/index.ts` continue to resolve their existing modules.
- `./cbor` maps to the relocated core CBOR output.

- [ ] **Step 1: Record the baseline.** Capture current `npm run typecheck`, `npm test`, `npm run build`, and `npm run test:package` results on the base commit.
- [ ] **Step 2: Move the portable source directories and facade.** Keep adapters, CLI, and Node files physically outside `src/core`; do not change implementation bodies as part of the move.
- [ ] **Step 3: Rewrite relative imports.** Update all internal imports, adapter imports, CLI imports, Node exports, and tests. Internal core modules must import focused sibling modules rather than `core/index.ts`.
- [ ] **Step 4: Add the core barrel and preserve the root barrel.** Re-export current domain, identity, errors, validation, CBOR, protocol, profile, port, service, and `MajikTicket` surfaces from `src/core/index.ts`. Keep root adapter exports in `src/index.ts`.
- [ ] **Step 5: Update the CBOR package target.** Change `package.json` `./cbor` type/import/default targets to `dist/core/cbor/index`.
- [ ] **Step 6: Verify boundaries.** Add a source-boundary test or static check that rejects imports from `../adapters`, `../cli`, or `../node` anywhere below `src/core`.
- [ ] **Step 7: Run verification.** `npm run typecheck`, `npm test`, `npm run build`, `npm run test:package`. Expected: all previous tests pass; root and existing subpaths import successfully.
- [ ] **Step 8: Commit.** `git add src test package.json && git commit -m "refactor: consolidate portable SDK under core"`.

### PR 2: Shared pure primitives and DRY consolidation

**Files:**
- Create: `src/core/utils/primitives/objects.ts`
- Create: `src/core/utils/primitives/json.ts`
- Create: `src/core/utils/primitives/timestamps.ts`
- Create: `src/core/utils/primitives/bytes.ts` only for operations confirmed to be duplicated.
- Modify: `src/core/validation/common.ts`, `src/core/validation/metadata.ts`, `src/core/validation/strict-json.ts`, `src/core/protocol/v1/wire.ts`, `src/core/protocol/v1/authority-records.ts`, `src/core/cbor/deterministic-cbor.ts`, and any other confirmed duplicate call sites.
- Create/modify: focused tests under `test/core/utils/primitives/**` and existing validation/protocol tests.

**Interfaces:**
- Primitive modules export deterministic functions with no hidden clock, random, I/O, or mutable global dependencies.
- Existing validation functions retain their public signatures and exact domain-specific errors.
- Generic JSON snapshots and ticket-metadata snapshots retain distinct semantics.

- [ ] **Step 1: Add failing equivalence tests for shared object inspection.** Cover plain/null-prototype records, arrays, accessors, symbols, non-enumerable properties, proxies that throw, and safe own-data-property reads.
- [ ] **Step 2: Extract object primitives.** Move the single authoritative implementations of plain-record and own-data-property inspection into `objects.ts`; update callers and retain compatibility re-exports where needed.
- [ ] **Step 3: Add failing JSON snapshot/freeze tests.** Cover dense arrays, cycles, custom prototypes, symbols, getters, disallowed keys, secret-like keys, depth/item/byte bounds, `MajikMoney`, and `Uint8Array` metadata cloning.
- [ ] **Step 4: Extract shared JSON primitives.** Centralize only mechanics that have equivalent semantics. Keep strict parser tokenization and ticket metadata special-value cloning in their owning modules.
- [ ] **Step 5: Add timestamp parity tests.** Prove that general canonical UTC timestamps continue to accept the existing optional zero-millisecond form, while event/V1 timestamps continue requiring exactly three millisecond digits and `Z`.
- [ ] **Step 6: Extract timestamp mechanics.** Add a pure canonical timestamp predicate/parser and have each validator map invalid values to its existing field/error contract.
- [ ] **Step 7: Audit byte/text duplication.** Extract only exact shared mechanics (for example, byte concatenation or UTF-8 comparison) when at least two production call sites need identical behavior. Do not invent an abstraction for one-off protocol code.
- [ ] **Step 8: Run focused regression tests, then full verification.** Run validation, metadata, CBOR, wire, authority-record, and adapter suites, then all four package commands. Expected: no golden-vector, serialized-byte, error-code, or validation-boundary changes.
- [ ] **Step 9: Commit.** `git add src/core test && git commit -m "refactor: centralize shared core primitives"`.

### PR 3: Curated developer-facing utils API

**Files:**
- Create: `src/core/utils/builders.ts`
- Create: `src/core/utils/parsing.ts`
- Create: `src/core/utils/serialization.ts`
- Create: `src/core/utils/inspection.ts`
- Create: `src/core/utils/index.ts`
- Modify: `src/core/index.ts`, `package.json`, `scripts/verify-package-exports.mjs`
- Create: `test/core/utils/builders.test.ts`, `test/core/utils/parsing.test.ts`, `test/core/utils/serialization.test.ts`, `test/core/utils/inspection.test.ts`, `test/package/utils-export.test.ts` if useful.

**Interfaces:**
- `createTicketDraft<P, TMetadata>(input: TicketDraftInput<P, TMetadata>, options?: MajikTicketFactoryOptions): MajikTicketDraft<P, TMetadata>`
- `detectTicketProtocol(input: unknown, options?: MajikTicketOptions): TicketProtocolDescriptor`
- `parseTicket(input: Uint8Array | ArrayBuffer, options?: MajikTicketOptions): Promise<MajikTicketDocument>`
- `parseTicketJSON(input: unknown, options?: MajikTicketOptions): MajikTicketDocument`
- `parseTicketJSONText(text: string, ticketOptions?: MajikTicketOptions, parserOptions?: StrictJsonTextOptions): MajikTicketDocument`
- `serializeTicket(document: MajikTicketDocument, options?: MajikTicketOptions): Promise<Uint8Array>`
- `serializeTicketJSON(document: MajikTicketDocument, options?: MajikTicketOptions): unknown`
- `inspectTicket(document: MajikTicketDocument): TicketInspection`
- `inspectTicketBytes(input: Uint8Array | ArrayBuffer, options?: MajikTicketOptions): Promise<TicketInspection>`
- `TicketInspection` includes protocol version from the document and an optional container version only when the serialized input header was available.
- Canonical payload helpers must call/re-export the existing `buildCanonicalTicketPayloadBytes` and `buildCanonicalTicketPayloadDigest` implementations with their existing typed data/registry requirements.

- [ ] **Step 1: Write failing draft-builder tests.** Assert injected identifier, clock, and profile registry options are honored and the utility produces the same draft as `MajikTicketFactory`.
- [ ] **Step 2: Implement builders.** Delegate `createTicketDraft` to `MajikTicketFactory`; delegate canonical payload helpers to the existing V1 functions without reimplementing transcript encoding.
- [ ] **Step 3: Write failing parser tests.** Assert binary, JSON-object, and strict JSON-text paths select the declared exact protocol tuple and never fall back to another handler.
- [ ] **Step 4: Implement parsing helpers.** Construct/use `MajikTicket` with caller-supplied options and call the existing methods. Preserve distinct binary/JSON/text inputs.
- [ ] **Step 5: Write failing serializer tests.** Assert byte output is identical to direct `MajikTicket.serialize` and JSON output matches `serializeJSON`.
- [ ] **Step 6: Implement serialization helpers.** Delegate to the public orchestrator.
- [ ] **Step 7: Define inspection shape and tests.** Include format, protocol/container version, ticket/authority/issuer IDs, profile, validity, usage, and explicit `trustState: "unverified"` plus `verificationStatus: "not_performed"`. Do not include unsupported claims about authenticity, eligibility, status freshness, or redemption state.
- [ ] **Step 8: Implement inspection helpers.** Read through the document's typed getters/`toData()`; binary inspection must parse first and then clearly report only structural information.
- [ ] **Step 9: Add the package exports and core barrel.** Re-export the curated utilities from `src/core/index.ts`, add exact `./utils` types/import/default paths, and add `./utils` to expected package exports in `verify-package-exports.mjs`.
- [ ] **Step 10: Test public package imports.** Build and import `majik-ticket/utils` from the package export smoke test, and assert declarations and runtime entry exist.
- [ ] **Step 11: Add public JSDoc.** Document utility parameter/return types, injected dependencies, structural-only inspection semantics, and the V1-only migration limitation in source comments and exported declarations.
- [ ] **Step 12: Run all package verification and commit.** `npm run typecheck`, `npm test`, `npm run build`, `npm run test:package`; then `git add src/core/utils package.json scripts test && git commit -m "feat: add developer utilities export"`.

### PR 4: Focused simplification of oversized modules

**Files:**
- Review: `src/core/services/issuance-coordinator.ts`, `src/core/services/verifier.ts`, `src/core/services/authority-trust-service.ts`, `src/core/protocol/v1/wire.ts`, `src/adapters/file-redemption-store.ts`, `src/cli/create-cli.ts`.
- Modify only modules where the audit identifies cohesive responsibilities or repeated implementation; place extracted modules alongside their owning service/protocol/adapter.

**Interfaces:**
- No externally visible API or behavior change is intended.
- Extracted modules remain within the existing architectural layer and cannot invert dependency direction.

- [ ] **Step 1: Inventory internal responsibilities and duplicate blocks.** For each listed file, identify repeated algorithms or cohesive groups with their callers/tests; do not split code solely by line count.
- [ ] **Step 2: Select one independently reviewable extraction.** Prefer the highest-impact duplication or clearest responsibility boundary; record moved symbols and dependencies in the PR description.
- [ ] **Step 3: Add/adjust regression tests before moving logic.** Assert outputs, error codes, immutability, and lifecycle boundary behavior remain identical.
- [ ] **Step 4: Extract with thin delegation.** Keep the original public service/interface stable; extracted helpers must not introduce additional mutable state or duplicate validation.
- [ ] **Step 5: Run focused tests and all package verification.** Expected: identical golden vectors, lifecycle results, CLI behavior, and adapter storage invariants.
- [ ] **Step 6: Repeat only for independently justified extractions.** A reviewable refactor may span more than one PR if the candidate modules are not independently safe.
- [ ] **Step 7: Run the complete verification gate.** `npm run typecheck`, `npm test`, `npm run build`, and `npm run test:package`; expected: all lifecycle, protocol, CLI, and adapter tests pass unchanged.
- [ ] **Step 8: Commit.** `git add src test && git commit -m "refactor: simplify core service internals"`.

### PR 5: Live HTTPS integration and security testing

**Plan:** [Node metadata refresh live HTTPS integration plan](2026-12-23-node-metadata-https-integration.md).

This is a separate, adapter-focused implementation after PRs 1–4. It adds real local HTTPS/DNS/socket/TLS/stream integration tests and does not change the public transport contract or relax production defaults.

### PR 6: Documentation, API reference, architecture, and complete checklist updates

**Files:**
- Modify: `README.md`, `docs/API_REFERENCE.md`, `docs/ARCHITECTURE.md`, `docs/PHASE_7_PLAN.md`, `ROADMAP.md`, `CHECKLIST.md`.
- Modify as affected: `docs/CLI.md`, `docs/THREAT_MODEL.md`, `MJKTIX_SPEC.md`, lifecycle/offline/metadata guides, and package examples.
- Reference: merged implementation PRs 1–5 and the approved designs from PR #37.

**Interfaces:**
- Documentation describes the actual final paths, public signatures, package exports, runtime requirements, and test evidence.
- No runtime behavior changes are intended.
- Checklist completion means evidence exists; it must not imply security certification, complete deployment integrations, or frozen V1 conformance.

- [ ] **Step 1: Audit public exports and source tree.** Read the final root/core barrels, package exports, generated declarations, CLI and Node entry points; record exact exported names and paths.
- [ ] **Step 2: Update the API reference.** Document the core façade and `majik-ticket/utils` functions with complete types, examples, injected dependency behavior, and the distinction between parse, inspect, verify, and redeem.
- [ ] **Step 3: Update architecture documentation.** Replace old source paths with `src/core`; describe core/adapters/CLI/Node boundaries, dependency direction, and shared primitive ownership.
- [ ] **Step 4: Reconcile security and protocol guides.** Update only the affected guides while preserving the normative MJKTIX V1 wire behavior, trust model, and explicit non-claims.
- [ ] **Step 5: Reconcile Phase 7 and roadmap status.** Record merged PRs 1–5, exact live HTTPS integration evidence, test commands, and any remaining deployment/release blockers.
- [ ] **Step 6: Complete the checklist.** Check only requirements backed by merged implementation or review evidence; leave deployment, trust, fuzzing, and independent review items open where evidence is still absent.
- [ ] **Step 7: Refresh README.** Align feature descriptions, package/runtime instructions, subpath exports, utility examples, security limitations, and project status with the final code.
- [ ] **Step 8: Verify links and examples.** Check internal links, code examples, package names, generated declaration paths, Node version claims, and ensure no stale pre-relocation paths remain.
- [ ] **Step 9: Run final documentation/package verification.** Run `npm run typecheck`, `npm test`, `npm run build`, and `npm run test:package`; run the live integration suite as part of the final combined gate. Expected: all documentation references resolve and all package gates pass.
- [ ] **Step 10: Commit.** `git add README.md docs ROADMAP.md CHECKLIST.md MJKTIX_SPEC.md && git commit -m "docs: finalize pre-release SDK documentation"`.

## Handoff

PR 5 is tracked in `docs/superpowers/plans/2026-12-23-node-metadata-https-integration.md` and runs after PRs 1–4. PR 6 is the final documentation reconciliation after PRs 1–5. Do not mix live transport testing or final documentation reconciliation into the earlier core PRs.
