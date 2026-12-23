# MajikTicket root profile creation shortcuts

**Status:** Approved design for implementation in PR `feat/root-profile-creation-shortcuts`.

## Intent

Make the root `MajikTicket` orchestrator convenient for applications that create and issue the built-in ticket profiles, without requiring callers to manually repeat each built-in profile descriptor. The same façade should make the three supported event attendance formats straightforward to express.

## Public API

Preserve the existing generic `createDraft()`, `issuer`, `profiles`, parsing, and serialization APIs.

Add these profile-specific methods to `MajikTicket`:

| Profile | Draft method | Issuance method |
| --- | --- | --- |
| Event entry | `createEventDraft(input)` | `issueEvent(input)` |
| Queue | `createQueueDraft(input)` | `issueQueue(input)` |
| Boarding pass | `createBoardingPassDraft(input)` | `issueBoardingPass(input)` |
| Reservation | `createReservationDraft(input)` | `issueReservation(input)` |
| Claim | `createClaimDraft(input)` | `issueClaim(input)` |
| Access pass | `createAccessPassDraft(input)` | `issueAccessPass(input)` |

Add attendance-format event methods:

- `createInPersonEventDraft(input)` / `issueInPersonEvent(input)`
- `createOnlineEventDraft(input)` / `issueOnlineEvent(input)`
- `createHybridEventDraft(input)` / `issueHybridEvent(input)`

## Input and return contracts

Export `TicketProfileDraftInput<P, TMetadata>`, defined as `Omit<TicketDraftInput<P, TMetadata>, "profile">`, so profile-specific helpers do not require the caller to repeat `profile.id` or `profile.version`.

Export `EventAttendanceDraftInput<TMetadata>`, which contains all common event draft input except `profile` and accepts an `EventTicketEntitlementProfileData` shape with `attendanceMode` omitted. The three attendance-format helpers supply the exact signed claim value themselves.

Each draft helper returns `MajikTicketDraft<P, TMetadata>` with the concrete built-in profile ID in its type.

Each issuance shortcut creates its corresponding draft and passes it to the existing `MajikTicketIssuer.issue()`. It returns `Promise<PendingTicket>`. It does not collect optional signatures, finalize, serialize, verify, or redeem the ticket.

## Behavioral constraints

- Every built-in helper injects the built-in profile ID and descriptor version `1`.
- Every helper uses the orchestrator's existing `MajikTicketFactory` and configured `TicketProfileRegistry`; no parallel validation is introduced.
- Attendance helpers create complete event entitlement data and set exactly `in-person`, `online`, or `hybrid` as the signed `attendanceMode`.
- Attendance mode is independent of display metadata. Helpers do not infer attendance mode from `venue` and do not insert a venue value.
- `online` is an attendance mode, not a meeting link or access credential.
- Event categories, event schedules, event inventory, catalogue, orders, payment settlement, join authorization, and event orchestration remain MajikEvent responsibilities.
- Custom profiles continue to use the existing generic `createDraft()` path.

## Approaches considered

1. **Flat root methods (selected):** discoverable methods directly on `MajikTicket`; least abstraction and matches the current façade.
2. Grouped factory namespaces such as `sdk.tickets.event`: more extensible, but adds a new object layer for simple delegates.
3. A separate profile-specific builder class: duplicates construction surface and moves convenience away from the root orchestrator.

Flat methods are selected because each method is a small delegate over the existing factory and issuer, not a separate service.

## Non-goals

No change to MJKTIX wire format, profile schemas, profile version, cryptographic lifecycle, signer policy, redemption accounting, protocol dispatch, or MajikEvent dependencies.
