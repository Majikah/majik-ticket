# MajikTicket Scoped Redemption and Receipt Design

**Status:** Proposed for review  
**Date:** 2026-12-23  
**Target:** `Majikah/majik-ticket`  
**Related design:** [Event entitlements and inclusion model](2026-12-23-majikticket-event-entitlements-design.md)

## 1. Intent

Extend the generic redemption boundary so one signed ticket can carry multiple independently consumable entitlements without weakening atomic usage guarantees.

This is required by event-entry@2: one ticket may authorize admission on multiple dates or sessions and may also include separately collectible items. The current store counts every redemption against one ticket-wide counter, which cannot distinguish those scopes.

## 2. Goals

- Add a typed redemption scope to consume requests, persisted records, and receipts.
- Preserve legacy behavior by treating an omitted scope as the single legacy `ticket` scope.
- Count and serialize redemption use independently for each authorized scope.
- Derive event scopes from validated signed claims; never trust a scanner-supplied arbitrary scope.
- Bind exact scope and fulfilled party/item quantity into a versioned signed receipt.
- Preserve exact idempotent retry behavior and the existing same-store concurrency boundary.
- Migrate existing file-store snapshots and receipt records without losing their original meaning.

## 3. Non-goals

- No global coordination between disconnected scanner devices.
- No eventual-consistency claim that prevents duplicate use before stores synchronize.
- No partial party admission or partial inclusion quantity fulfillment.
- No payment capture, order lookup, inventory mutation, or item catalogue logic.
- No change to cryptographic ticket payload or event profile fields; those are specified in the related event-entitlements design.

## 4. Current constraint

Today, `RedemptionConsumeRequest` carries ticket identity, digest, redemption ID, verifier identity, ticket-level usage policy, validity, and timestamps, but no scope. `FileRedemptionStore` counts all committed records for a ticket ID. A three-day ticket with a maximum of three uses could therefore spend all three uses on its first day. Merely signing a three-element date array does not fix the storage invariant.

## 5. Scope model

Introduce a generic, typed scope representation that can express:

- `ticket`: the one legacy scope used when no explicit scope is provided;
- `event-attendance-date`: one authorized event date;
- `event-attendance-session`: one authorized session;
- `event-inclusion-once`: one inclusion grant;
- `event-inclusion-date`: one inclusion grant on one authorized date;
- `event-inclusion-session`: one inclusion grant for one authorized session.

The canonical scope key must be unambiguous and collision-safe. It must be derived from typed, bounded components rather than concatenating raw user strings with an ambiguous delimiter. The store persists the normalized scope and compares it as part of idempotency checks.

For event-entry@2, verifier/redeemer logic validates that the scope is authorized by signed profile data and, where required, authenticated event context. The caller may request a redemption for a scope, but the core rejects a date, session, or inclusion ID absent from the signed entitlement.

## 6. Usage accounting

- The existing usage policy continues to represent the maximum uses allowed in the selected scope.
- For legacy tickets, there is only one `ticket` scope, so `single`, `limited`, and `unlimited` retain their current behavior.
- For event attendance, each authorized date/session is an independent scope. The ticket's usage policy applies independently inside that scope. With `single`, the party can be admitted once on each authorized date/session; with `limited`, the limit is per date/session.
- Each inclusion has a separate scope or set of scopes. Its initial policy is one atomic fulfillment per authorized inclusion scope; the item quantity is not a repeated-redemption count.
- Admission usage cannot consume an inclusion scope. Redeeming one inclusion cannot consume another inclusion or a future attendance date.
- If an aggregate, ticket-wide cap across all scopes is ever required, it must be a separate explicit policy with a clear representation; do not simulate it by summing unrelated per-scope records.

This per-scope interpretation is available only when the event profile supplies explicit authorized scopes. It does not change how existing unscoped tickets are counted.

## 7. Idempotency, concurrency, and receipts

- A redemption ID remains unique within a ticket across all scopes.
- Repeating the same redemption ID with the same ticket digest, scope, verifier identity, and fulfillment data returns the exact committed receipt.
- Reusing the same redemption ID with a different scope or fulfillment data returns a typed conflict.
- Store serialization and atomic persistence apply within each ticket/scope; concurrent requests for one scope cannot exceed its configured usage.
- The receipt schema is versioned for scoped details. Keep receipt v1 parsing and verification intact.
- A scoped receipt binds ticket ID, authority ID, canonical payload digest, scope, redemption ID, verifier ID, redemption timestamps, scope-specific ordinal/remaining-use information, and fulfilled quantity.
- Attendance receipt quantity equals the signed party size. Inclusion receipt quantity equals the signed inclusion quantity for that scope.
- Receipt verification confirms signature and structural binding. It does not independently prove that guests physically arrived or goods were actually handed over.

## 8. File store, import/export, and synchronization

- Persist a canonical normalized scope on new records.
- Bump the file-ledger snapshot schema where necessary; parse old snapshots by assigning their records to the legacy `ticket` scope.
- Preserve original redemption IDs, ordinals, timestamps, digests, and receipt bytes when migrating old records.
- New export/import paths round-trip scope data and reject duplicate, conflicting, or malformed scoped records.
- Receipt synchronization deduplicates on stable redemption identity and compares scope plus signed receipt content. Same ticket and different scopes are not duplicate admissions.
- The store's guarantee remains limited to its coordination scope. Separate disconnected files or databases can each accept a redemption before exchanging receipts.

## 9. Compatibility

- Existing `RedemptionStore` adapters receiving requests without a scope continue to behave as a single ticket-wide scope.
- The new scope contract should be additive where possible. If a custom store implementation must change, compiler errors and migration notes must state the exact new requirement.
- Existing receipt v1 documents remain verifiable.
- Existing ledger snapshots remain importable and map to the `ticket` scope.
- New event scopes and receipt v2 must not be silently represented as legacy ticket-wide records.
- No fallback may reinterpret a malformed or unknown scope as a legacy scope.

## 10. Acceptance

Tests must prove legacy ticket behavior, per-date and per-session isolation, distinct inclusion scopes, exact retry behavior, scope-substitution rejection, same-scope concurrency, receipt verification, legacy snapshot migration, scoped export/import, and rejection of an unauthorized caller-selected scope. No test may claim cross-device global uniqueness where no shared store exists.
