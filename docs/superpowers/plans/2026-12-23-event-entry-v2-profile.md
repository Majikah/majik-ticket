# Event-entry@1 Entitlements Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Extend the existing `event-entry@1` profile with signed attendance mode, date/session access, party size, optional seats, and unified included/giveaway/paid-add-on inclusion claims before the SDK's first release.

**Architecture:** Reuse the existing profile registry and generic deterministic JSON-to-CBOR mapping. Keep one `event-entry@1` handler and the existing typed draft/document APIs; validate legacy claims or a complete entitlement-bearing shape, and keep online venue metadata unsigned/display-only.

**Tech Stack:** TypeScript, Node.js `>=22.12.0`, Vitest, deterministic CBOR, MajikTicket core.

**Spec:** `docs/superpowers/specs/2026-12-23-majikticket-event-entitlements-design.md`

## Global Constraints
- V1 schema, canonicalization, and existing golden bytes remain unchanged.
- V2 is profile ID `event-entry`, descriptor version `2`.
- Security-relevant attendance and inclusion claims live in signed `profileData`; metadata remains unsigned.
- Date scopes use the signed IANA zone and sorted unique `YYYY-MM-DD` values.
- Party size includes the primary attendee; seat assignment count equals party size.
- Paid add-on references are linkage only; MajikEvent verifies settlement before issuing.
- MajikTicket has no MajikEvent, payment, catalogue, or online-access dependency.
- Scoped redemption and receipt-v2 are a separate follow-up PR.

## Review Focus
1. V1 byte compatibility — preserve existing canonical event-entry@1 golden vector.
2. Profile/version mismatch — reject unsupported versions and partial entitlement sets.
3. Calendar/time-zone errors — reject impossible dates, invalid zones, duplicates, and unsorted lists.
4. Inclusion scope escalation — require matching date/session access mode and subset.
5. Party and inclusion bounds — reject party/seat mismatch, duplicate seats/IDs, missing purchase reference, and invalid quantity.

## File Structure
- `src/core/domain/profiles.ts`: event-entry@1 base and entitlement data types.
- `src/core/domain/types.ts`, `draft.ts`, `ticket-document.ts`, `services/factory.ts`, `majik-ticket.ts`: retain the existing two-generic authoring/document APIs.
- `src/core/validation/profiles.ts`, `profiles/registry.ts`: validate base and complete entitlement-bearing claims through the single @1 handler.
- `src/core/domain/metadata.ts`, `validation/metadata.ts`, `protocol/v1/metadata-codec.ts`: address-or-online venue metadata.
- Tests: domain validator/type tests, registry, metadata codec, wire mapping, full issue/finalize/parse/verify lifecycle.
- Docs: `MJKTIX_SPEC.md`, `docs/API_REFERENCE.md`, `docs/ARCHITECTURE.md`, and README profile inventory.

## Task 1: Versioned domain types
- [ ] Add V2 claim unions and `EventTicketProfileDataV2`.
- [ ] Add the profile-version generic to draft inputs/snapshots, documents, finalized data, draft/document classes, factory, and facade.
- [ ] Add type tests proving V1 and V2 authoring are separate and factory inference preserves literal version.
- [ ] Run typecheck and focused domain tests.
- [ ] Commit: `feat: add version-aware event profile types`.

## Task 2: V2 validator and registry
- [ ] Add strict date/session, attendance, party, seat, inclusion-source, inclusion-scope, and quantity validation with the documented maxima in the design.
- [ ] Register only event-entry@1; preserve unknown-critical fail-closed behavior.
- [ ] Add negative tests for every Review Focus item.
- [ ] Run profile validator and registry tests.
- [ ] Commit: `feat: validate event-entry v1 entitlements`.

## Task 3: Online venue metadata
- [ ] Export `EventVenueAddress` and define `EventVenueAddress | "online"`.
- [ ] Validate exact lowercase `"online"` only; preserve existing physical address rules.
- [ ] Pass scalar `"online"` through CBOR and JSON metadata codecs.
- [ ] Add positive/negative metadata tests.
- [ ] Commit: `feat: support online event venue metadata`.

## Task 4: Wire and lifecycle coverage
- [ ] Test V2 deterministic CBOR and UUID byte mapping.
- [ ] Test full sign/finalize/serialize/parse/verify for V2 including all inclusion sources.
- [ ] Preserve the V1 canonical golden vector unchanged.
- [ ] Commit: `test: cover event-entry v1 entitlement wire and lifecycle`.

## Task 5: Normative docs
- [ ] Document legacy and entitlement-bearing event-entry@1 claim shapes, exact bounds, dates/time-zone semantics, inclusion grants and metadata venue union in the normative spec.
- [ ] Update API reference and architecture boundary.
- [ ] Update README profile inventory only where needed.
- [ ] Verify docs match implemented/tested behavior.
- [ ] Commit: `docs: specify event-entry v1 entitlements`.

## Final Verification
Run from Windows PowerShell:
```powershell
npm run typecheck
npm test
npm run build
npm run test:package
```
Expected: all pass, V1 canonical vector unchanged, V2 profile tests and lifecycle pass, no new dependency or MajikEvent/payment coupling.

**Execution limitation:** this environment has GitHub repository access but no local checkout or installed project dependencies, and the shell cannot resolve github.com. Do not claim local test/typecheck/build success; run these maintainer checks from the Windows checkout before merging.

## Follow-on Workstream
The independent scoped-redemption design gets its own plan and implementation PR after this PR merges.
