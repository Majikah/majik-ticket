# Event-entry@1 Entitlements Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Extend the existing `event-entry@1` profile with signed attendance mode, date/session access, party size, optional seat assignments, and unified included/giveaway/paid-add-on claims before the SDK's first release.

**Architecture:** Keep one `event-entry@1` profile handler. Accept the existing basic event claim shape or the complete entitlement-bearing shape. If any entitlement field is present, `attendanceMode`, `access`, and `partySize` are all required. Preserve the existing two-generic draft/document API; do not add a profile-version generic. Online venue metadata remains unsigned and display-only.

**Tech Stack:** TypeScript, Node.js `>=22.12.0`, Vitest, deterministic CBOR, MajikTicket core.

**Spec:** `docs/superpowers/specs/2026-12-23-majikticket-event-entitlements-design.md`

## Global Constraints

- The SDK is not yet released, so no event-entry profile-version migration is needed.
- All event-entry claims use profile ID `event-entry`, descriptor version `1`.
- Existing basic event-entry claims remain accepted.
- Security-relevant attendance and inclusion claims live in signed `profileData`; metadata remains unsigned.
- Date scopes use the signed IANA zone and sorted unique `YYYY-MM-DD` values.
- Party size includes the primary attendee; seat assignment count equals party size.
- Paid add-on references are linkage only; MajikEvent verifies settlement before issuing.
- MajikTicket has no MajikEvent, payment, catalogue, or online-access dependency.
- Scoped redemption and receipt-v2 are a separate follow-up PR.

## Review Focus

1. Preserve the existing basic event-entry canonical vector.
2. Accept complete entitlement claims under profile version 1 and reject partial entitlement sets.
3. Reject impossible dates, invalid zones, duplicates, and unsorted lists.
4. Require matching date/session access mode and inclusion-scope subsets.
5. Reject party/seat mismatch, duplicate seats/IDs, missing purchase reference, and invalid quantity.

## File Structure

- `src/core/domain/profiles.ts`: basic event-entry@1 and strongly typed entitlement-bearing data shapes.
- `src/core/domain/types.ts`, `draft.ts`, `ticket-document.ts`, `services/factory.ts`, `majik-ticket.ts`: retain the existing two-generic authoring/document APIs.
- `src/core/validation/profiles.ts`, `profiles/registry.ts`: validate basic or complete entitlement-bearing claims through the single @1 handler.
- `src/core/domain/metadata.ts`, `validation/metadata.ts`, `protocol/v1/metadata-codec.ts`: address-or-online venue metadata.
- Tests: domain validator/type tests, registry, metadata codec, wire mapping, full issue/finalize/parse/verify lifecycle.
- Docs: `MJKTIX_SPEC.md`, `docs/API_REFERENCE.md`, `docs/ARCHITECTURE.md`, and README profile inventory.

## Task 1: Event-entry@1 domain types

- [ ] Add attendance/access/inclusion unions and `EventTicketEntitlementProfileData`.
- [ ] Keep the current draft/document generic surface; no profile-version generic.
- [ ] Add type tests showing basic and entitlement-bearing claims use descriptor version 1.
- [ ] Run typecheck and focused domain tests.
- [ ] Commit: `feat: add event-entry v1 entitlement types`.

## Task 2: Single event-entry@1 validator

- [ ] Add strict date/session, attendance, party, seat, inclusion-source, inclusion-scope, and quantity validation with the documented maxima.
- [ ] Register only event-entry@1; preserve unknown-critical fail-closed behavior.
- [ ] Reject partial entitlement sets and unknown claims.
- [ ] Run profile validator and registry tests.
- [ ] Commit: `feat: validate event-entry v1 entitlements`.

## Task 3: Online venue metadata

- [ ] Export `EventVenueAddress` and define `EventVenueAddress | "online"`.
- [ ] Validate exact lowercase `"online"` only; preserve existing physical address rules.
- [ ] Pass scalar `"online"` through CBOR and JSON metadata codecs.
- [ ] Add positive/negative metadata tests.
- [ ] Commit: `feat: support online event venue metadata`.

## Task 4: Wire and lifecycle coverage

- [ ] Test deterministic CBOR and UUID byte mapping for event-entry@1 entitlements.
- [ ] Test full sign/finalize/serialize/parse/verify for event-entry@1 including all inclusion sources.
- [ ] Preserve the existing basic event-entry canonical vector.
- [ ] Commit: `test: cover event-entry v1 entitlement wire and lifecycle`.

## Task 5: Normative docs

- [ ] Document basic and entitlement-bearing event-entry@1 claim shapes, bounds, date/time-zone semantics, inclusion grants, and online venue metadata.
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

Expected: all pass, the basic event-entry canonical vector remains unchanged, entitlement validation and lifecycle tests pass, and there is no new dependency or MajikEvent/payment coupling.

**Execution limitation:** this environment has GitHub repository access but no local checkout or installed project dependencies, and the shell cannot resolve github.com. Do not claim local test/typecheck/build success; run these maintainer checks from the Windows checkout before merging.

## Follow-on Workstream

The independent scoped-redemption design gets its own implementation plan and PR after this PR merges.
