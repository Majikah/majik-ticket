# Event-entry@2 Profile Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Add a strictly versioned `event-entry@2` profile that signs attendance mode, date/session access, party size, optional seats, and unified complimentary/giveaway/paid-add-on inclusions while preserving every `event-entry@1` behavior.

**Architecture:** Reuse the existing profile registry and generic JSON-to-CBOR mapping. Add version-aware TypeScript profile-data generics while keeping V1 types as the default for version-specific authoring; validate V2 claims through a separate registry handler. Keep event venue metadata display-only and extend its existing codec to accept the literal `"online"`.

**Tech Stack:** TypeScript, Node.js `>=22.12.0`, Vitest, deterministic CBOR, existing MajikTicket core and profile registry.

**Spec:** `docs/superpowers/specs/2026-12-23-majikticket-event-entitlements-design.md`

## Global Constraints

- `event-entry@1` validation, canonical bytes, and existing V1 documents remain unchanged.
- V2 uses profile ID `event-entry` with descriptor version `2`; unknown critical versions continue to fail closed.
- V2 entitlements live in signed `profileData`; outer metadata remains display-only and outside the payload digest.
- Date-based access uses its signed IANA time zone and explicit sorted unique `YYYY-MM-DD` dates.
- Date/session inclusion scopes must match the ticket access mode and be subsets of its signed allowlist.
- `partySize` includes the primary attendee; any `seatAssignments` array has exactly that many unique references.
- `included`, `giveaway`, and `paid-addon` are sources of one inclusion model. Paid add-ons require a host-side `purchaseRef`; MajikTicket does not verify payment.
- No payment, catalogue, schedule, seat-inventory, online-join, or MajikEvent dependency may be added to core.
- No redemption-store or receipt semantics are implemented in this PR; they belong to the separate scoped-redemption workstream.
- No runtime dependency or network call is added.

## Review Focus

1. **V1 byte compatibility:** the canonical V1 golden vector and existing event-entry@1 files remain byte-identical; retain the existing golden-vector assertion unchanged.
2. **Profile/version mismatch:** V1 data is not accepted as event-entry@2 and V2-only fields are not accepted by event-entry@1; test both directions.
3. **Invalid date/time-zone input:** reject impossible Gregorian dates, unsupported IANA zones, duplicates, and non-sorted lists.
4. **Scope escalation:** a per-date inclusion cannot refer to an ungranted date; a per-session inclusion cannot refer to an ungranted session or pair with date-based access.
5. **Party/inclusion inconsistencies:** reject duplicated seats, seat count different from `partySize`, duplicate inclusion IDs, missing paid-add-on purchase references, and out-of-range quantities.

## File Structure

**Domain and authoring types**
- Modify `src/core/domain/profiles.ts`: define V2 attendance, access, source, inclusion, and profile-data types; add version-aware profile-data mapping.
- Modify `src/core/domain/types.ts`: thread profile-version generic through draft/document snapshots and inputs.
- Modify `src/core/domain/draft.ts`: preserve profile version in the typed draft.
- Modify `src/core/domain/ticket-document.ts`: preserve profile version through documents and typed event-ticket projection.
- Modify `src/core/services/factory.ts`: infer and preserve profile version at draft creation.
- Modify relevant domain/core barrels to export the new public types.

**Validation and metadata**
- Modify `src/core/validation/profiles.ts`: implement strict V2 claim validation and bounded collection checks.
- Modify `src/core/profiles/registry.ts`: register event-entry versions 1 and 2 separately.
- Modify `src/core/domain/metadata.ts`: define `EventVenueAddress | "online"`.
- Modify `src/core/validation/metadata.ts`: accept only exact `"online"` or the existing strict address object.
- Modify `src/core/protocol/v1/metadata-codec.ts`: round-trip the literal venue value.

**Tests and normative docs**
- Modify `test/domain/profiles.test.ts`, `test/profiles/registry.test.ts`, `test/domain/metadata.test.ts`, `test/protocol/v1/metadata-codec.test.ts`, and `test/protocol/v1/wire.test.ts`.
- Add V2 issue/finalize/serialize/parse/verify coverage in `test/e2e/ticket-lifecycle.test.ts`.
- Update `MJKTIX_SPEC.md`, `docs/API_REFERENCE.md`, `docs/ARCHITECTURE.md`, and the README profile inventory if present.

## Task 1: Version-aware domain types

**Files:** `src/core/domain/profiles.ts`, `src/core/domain/types.ts`, `src/core/domain/draft.ts`, `src/core/domain/ticket-document.ts`, `src/core/services/factory.ts`, domain barrels, `test/domain/metadata.test.ts`.

**Produces:** exported `EventAttendanceMode`, `EventAccess`, `EventInclusionSource`, `EventInclusionRedemption`, `EventTicketInclusion`, and `EventTicketProfileDataV2`; version-aware `TicketProfileDataForVersion<P,V>`; draft/document/factory generics that carry literal profile version.

- [ ] Write type-level tests: V1 retains existing fields; V2 requires `attendanceMode`, `access`, and `partySize`; factory infers version 1 vs 2; custom profile versions remain record-shaped.
- [ ] Confirm the tests fail before implementation when a local checkout is available.
- [ ] Implement version-aware generics with default `V = number` at generic boundaries so custom versions remain expressible; retain existing two-parameter call sites and metadata inference.
- [ ] Run `npm run typecheck` and focused domain tests; confirm legacy type call sites compile.
- [ ] Commit: `feat: add version-aware event profile types`.

## Task 2: V2 profile validator and registry

**Files:** `src/core/validation/profiles.ts`, `src/core/profiles/registry.ts`, `test/domain/profiles.test.ts`, `test/profiles/registry.test.ts`.

**Produces:** `validateEventTicketProfileDataV2(value): asserts value is EventTicketProfileDataV2`; default registry includes event-entry@1 and @2.

Validation limits selected for this first implementation:
- Date access: 1–3660 sorted unique canonical calendar dates, year 0001–9999, valid IANA time zone.
- Session access: 1–4096 sorted unique bounded session references.
- Party size: 1–10,000.
- Seat references: exactly `partySize` unique values when present; maximum 128 characters each.
- Inclusions: 0–128 entries; unique inclusion IDs up to 128 characters; item/purchase/campaign references up to 512 characters; quantity 1–1,000,000.
- Attendance modes are exactly `in-person`, `online`, or `hybrid`.
- Inclusion sources and redemption modes are exact discriminated objects; per-date/per-session modes must match and remain within the signed access allowlist.
- Reuse the common error and validation helpers; do not edit V1 validator semantics.

- [ ] Add valid and invalid V2 validator/registry tests first, including exact-key, sorting, bounds, leap-day, invalid time zone, scope-subset, and source requirements.
- [ ] Confirm expected failures before implementation when a local checkout is available.
- [ ] Implement the separate V2 validator and register it beside V1.
- [ ] Run `npx vitest run test/domain/profiles.test.ts test/profiles/registry.test.ts`.
- [ ] Commit: `feat: validate event-entry v2 claims`.

## Task 3: Online venue metadata

**Files:** `src/core/domain/metadata.ts`, `src/core/validation/metadata.ts`, `src/core/protocol/v1/metadata-codec.ts`, `test/domain/metadata.test.ts`, `test/protocol/v1/metadata-codec.test.ts`.

**Produces:** exported `EventVenueAddress`; `EventVenue = EventVenueAddress | "online"`.

- [ ] Add tests: physical object still valid; exact `"online"` valid; `"Online"`, arbitrary strings, arrays, and malformed address objects rejected.
- [ ] Confirm expected failures before implementation when a local checkout is available.
- [ ] Update validation and codec so `"online"` passes through as a scalar while address-map coordinate encoding is unchanged.
- [ ] Run `npx vitest run test/domain/metadata.test.ts test/protocol/v1/metadata-codec.test.ts`.
- [ ] Commit: `feat: support online event venue metadata`.

## Task 4: V2 wire and lifecycle coverage

**Files:** `src/core/protocol/v1/wire.ts` only if tests prove a V2-specific adjustment is necessary; `test/protocol/v1/wire.test.ts`; `test/e2e/ticket-lifecycle.test.ts`.

**Produces:** V2 profile data serializes through the existing deterministic map codec; event-entry `eventId` remains a 16-byte UUID in V1 and V2.

- [ ] Add tests for V2 deterministic CBOR round-trip, UUID byte mapping, profile-version dispatch, and complete issue/finalize/serialize/parse/verify.
- [ ] Confirm missing behavior before implementation when a local checkout is available; retain existing V1 golden bytes/digest unchanged.
- [ ] Implement only the wire changes strictly required; do not add custom nested CBOR encoders.
- [ ] Run focused wire/lifecycle tests.
- [ ] Commit: `test: cover event-entry v2 wire and lifecycle`.

## Task 5: Normative specification and API docs

**Files:** `MJKTIX_SPEC.md`, `docs/API_REFERENCE.md`, `docs/ARCHITECTURE.md`, `README.md` only where profile inventory is described.

- [ ] Document event-entry@1 and @2 separately, exact claims/union branches/bounds, timezone/date semantics, inclusion grants, version dispatch, and online venue metadata.
- [ ] Document that metadata `"online"` does not grant join access; that is resolved by MajikEvent after verification.
- [ ] Document that scoped redemption and receipt v2 are separate follow-on work, not implemented by this profile PR.
- [ ] Re-read docs against source and tests; commit: `docs: specify event-entry v2 profile`.

## Final Verification

Run in PowerShell from the repository root:

```powershell
npm run typecheck
npm test
npm run build
npm run test:package
```

Expected: all commands pass; the V1 canonical golden vector is byte-identical; V2 strict validation and lifecycle tests pass; no new runtime dependency or MajikEvent/payment coupling exists.

**Execution limitation:** this implementation environment has GitHub repository access but cannot resolve github.com from its local shell and has no mounted project checkout or installed dependencies. The remote branch can be prepared and statically inspected, but maintainer commands and the strict RED→GREEN observations must be run from the Windows checkout before merging. The implementation must not be described as test-passing until those outputs are reviewed.

## Follow-on Workstream

The independent [scoped redemption and receipt design](../specs/2026-12-23-majikticket-scoped-redemption-design.md) receives its own implementation plan after this profile PR is merged. It adds date/session/inclusion consumption and scope-aware receipts without changing legacy ticket-wide accounting.
