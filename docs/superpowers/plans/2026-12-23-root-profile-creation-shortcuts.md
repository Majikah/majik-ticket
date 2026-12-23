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

- [ ] **Step 1: Write failing root façade tests** for all six profile draft helpers, the three attendance-mode helpers, and representative issuance delegation through an injected issuer. Assert the exact profile descriptor, profile data, pending result identity, and that `issuer.issue` receives the helper-created draft.
- [ ] **Step 2: Verify the expected failure** by running `npm test -- test/protocol/root-orchestrator.test.ts` and `npm run typecheck`.
- [ ] **Step 3: Write failing type-contract tests** proving callers omit `profile`, receive the concrete profile ID, and supply complete event entitlement claims without `attendanceMode`.
- [ ] **Step 4: Verify the expected type failures** with `npm run typecheck`.
- [ ] **Step 5: Implement the exported input aliases** in `src/core/domain/types.ts`.
- [ ] **Step 6: Implement the profile-specific draft methods** in `src/core/majik-ticket.ts` using one private typed helper that delegates to the existing factory with descriptor version `1`.
- [ ] **Step 7: Implement event attendance methods** by adding the exact signed `attendanceMode` and delegating to the same event draft path.
- [ ] **Step 8: Implement issuance shortcuts** by passing each typed draft to `this.issuer.issue()` and returning the resulting pending handle without implicit finalization.
- [ ] **Step 9: Run targeted tests and typecheck**; verify all new tests pass and no previous tests regress.

### Task 2: API documentation and examples

**Files:**
- Modify: `README.md`
- Modify: `docs/API_REFERENCE.md`
- Modify: `docs/ARCHITECTURE.md`

- [ ] **Step 1: Document** the full method matrix, input aliases, return values, and explicit pending/finalization lifecycle.
- [ ] **Step 2: Add examples** for one generic profile, one attendance-format event, and an issuance shortcut followed by explicit signature collection/finalization.
- [ ] **Step 3: Document boundaries**: unsigned venue metadata is separate from signed attendance mode; MajikEvent owns event-category and event-management behavior.
- [ ] **Step 4: Review** all examples against the public types and run `npm run typecheck`, `npm test`, `npm run build`, and `npm run test:package`.

## Completion checks

Run from repository root:

```powershell
npm run typecheck
npm test
npm run build
npm run test:package
```

The PR must report any checks not executed in a maintainer checkout; no unobserved check may be described as passing.
