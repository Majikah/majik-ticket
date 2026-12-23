# Root Profile Creation and Issuance Shortcuts Implementation Plan

> **For agentic workers:** Use superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox syntax for tracking.

**Goal:** Add flat, typed profile-specific draft and pending-issuance shortcuts to the root `MajikTicket` façade.

**Architecture:** The root orchestrator supplies built-in profile descriptors and delegates creation to its existing factory. Issuance helpers pass the resulting typed drafts to the existing issuer; event attendance helpers supply the signed attendance mode. No profile validator or signing implementation is duplicated.

**Tech Stack:** TypeScript, Vitest, existing MajikTicket factory/issuer/profile registry.

**Spec:** `docs/superpowers/specs/2026-12-23-root-profile-creation-shortcuts-design.md`

## Global Constraints

- All built-in descriptors use their existing registered profile ID and version `1`.
- Event attendance values are exactly `in-person`, `online`, and `hybrid`.
- Issuance shortcuts return `Promise<PendingTicket>`; finalization remains explicit.
- The existing generic `createDraft()` and all custom-profile behavior remain unchanged.
- MajikTicket must not depend on MajikEvent.
- The configured profile registry and factory remain the sole draft validation path.

## Review Focus

- A custom profile continues to use generic `createDraft()`, not a built-in shortcut.
- An attendance shortcut cannot accidentally omit required signed event entitlements.
- An event attendance shortcut overrides no unsigned venue metadata and never creates join credentials.
- An unavailable issuer still rejects through the existing `OperationNotImplementedError` boundary.
- A configured custom profile registry is honored by every new helper.

---

### Task 1: Root profile draft and issuance helpers

**Files:**
- Modify: `src/core/domain/types.ts`
- Modify: `src/core/majik-ticket.ts`
- Test: `test/protocol/root-orchestrator.test.ts`
- Test: `test/domain/root-profile-shortcuts-types.test.ts`

**Interfaces:**
- Produces `TicketProfileDraftInput<P extends TicketProfileId, TMetadata extends TicketMetadata = TicketMetadata>`.
- Produces `EventAttendanceDraftInput<TMetadata extends TicketMetadata = TicketMetadata>`.
- Adds the six profile draft methods, six profile issuance methods, and six event attendance-format methods listed in the spec.
- All built-in draft methods return their profile-specialized `MajikTicketDraft`; all issue methods return `Promise<PendingTicket>`.

- [x] **Step 1: Write root façade tests** for all six profile draft helpers, all three attendance-mode helpers, and all nine issuance shortcuts. Assert profile descriptors, signed attendance claims, pending-result identity, and delegation to the injected issuer.
- [ ] **Step 2: Verify the expected test/type failures.** Not executed in this connector-only environment; no repository checkout or test runner is available here.
- [x] **Step 3: Write type-contract tests** proving callers omit `profile`, receive the concrete profile ID, and supply complete event entitlement claims without `attendanceMode`.
- [ ] **Step 4: Verify the expected type failures.** Not executed in this connector-only environment.
- [x] **Step 5: Add exported input aliases** in `src/core/domain/types.ts`.
- [x] **Step 6: Add profile-specific draft methods** in `src/core/majik-ticket.ts` using one private typed helper that delegates to the existing factory with descriptor version `1`.
- [x] **Step 7: Add event attendance methods** that inject the exact signed `attendanceMode` and delegate to the same event draft path.
- [x] **Step 8: Add issuance shortcuts** that pass each typed draft to the existing issuer and return its pending handle without implicit finalization.
- [ ] **Step 9: Run targeted tests and typecheck.** Maintainer validation is pending.

### Task 2: API documentation and examples

**Files:**
- Modify: `README.md`
- Modify: `docs/API_REFERENCE.md`
- Modify: `docs/ARCHITECTURE.md`

- [x] **Step 1: Document** the complete method matrix, input aliases, return values, and explicit pending/finalization lifecycle.
- [x] **Step 2: Add examples** for attendance-format event creation and issuance followed by explicit finalization.
- [x] **Step 3: Document boundaries**: unsigned venue metadata is separate from signed attendance mode; MajikEvent owns event-category and event-management behavior.
- [ ] **Step 4: Run** `npm run typecheck`, `npm test`, `npm run build`, and `npm run test:package`. These commands remain unexecuted; the PR must not be considered test-passing until a maintainer runs them.

## Completion checks

Run from repository root:

```powershell
npm run typecheck
npm test
npm run build
npm run test:package
```

No check that has not been executed may be described as passing.
