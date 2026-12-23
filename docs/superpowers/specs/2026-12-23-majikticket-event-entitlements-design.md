# MajikTicket Event Entitlements and Inclusion Model

**Status:** Approved design  
**Date:** 2026-12-23  
**Target:** `Majikah/majik-ticket`

## 1. Intent

Extend MajikTicket's event-entry credential model so a future MajikEvent SDK can issue and verify flexible event tickets without owning a second ticket protocol.

The event credential must express in-person, online, or hybrid attendance; one-day, multi-day, or selected-session admission on one ticket; a signed total party size; optional party seat assignments; and complimentary inclusions, promotional giveaways, and separately paid add-ons as one consistent signed entitlement model.

MajikTicket remains a portable credential, verification, and redemption SDK. MajikEvent owns event/catalogue/schedule/inventory/order/payment workflows and supplies the authenticated context used to issue and evaluate these credentials.

## 2. Goals

1. Keep the profile descriptor at `event-entry@1`; the SDK has not been released, so this model can be added before a compatibility/version split is needed.
2. Extend the existing event-entry profile with richer admission and inclusion claims.
3. Put attendance mode, access dates/sessions, party size, seat assignments, and inclusion grants inside the canonical signed ticket payload.
4. Make date scopes explicit and stable at issuance; adding event dates later must not silently broaden an existing ticket.
5. Model complimentary ticket inclusions, giveaways, and paid add-ons using one inclusion structure.
6. Make admission redemption and item-collection redemption independently consumable and auditable.
7. Preserve offline verification and the existing same-store coordination limitation.
8. Keep MajikTicket independent of MajikEvent and payment-provider integrations.

## 3. Non-goals

- No marketplace, checkout, payment processing, refunds, tax calculation, catalogue pricing, inventory reservation, or payment-provider adapter in MajikTicket.
- No event creation, schedule management, seat-map management, or attendee booking workflows.
- No online meeting URL, access token, password, QR bearer secret, or reusable stream credential in unsigned metadata or signed public ticket claims.
- No partial fulfillment of one inclusion quantity in this initial model. Each inclusion scope is collected as one atomic quantity; separate inclusion IDs can represent separate pickups.
- No partial arrival for one party credential. One successful admission redemption admits the complete signed party.
- No contest judging, scoring, winner selection, or competition workflow. An award may be issued as a giveaway inclusion or a separate claim credential.
- No change to existing V1 cryptographic algorithms, signature policy, authority trust, ticket expiry, or payload canonicalization rules.

## 4. Approaches considered

### A. Introduce a second event-entry profile version before the first SDK release — not selected

A separate profile version would be appropriate after a released event-entry@1 schema needs an incompatible change. That compatibility constraint does not exist yet. Introducing another version now would add unnecessary branching to domain types, the registry, authoring APIs, and tests.

### B. Extend event-entry@1 in place — selected

Keep the profile ID and descriptor version at `event-entry@1`. Accept the existing basic event claim shape and a complete entitlement-bearing shape under the same handler. In the entitlement-bearing shape, `attendanceMode`, `access`, and `partySize` are mandatory together; partial entitlement sets fail closed. All attendance and inclusion claims remain first-class signed `profileData`, not application-defined extensions. Scoped redemption remains a separate implementation workstream.

This gives MajikEvent one portable event credential without adding an unreleased schema-version branch or weakening the signed entitlement boundaries.

### C. Issue a separate ticket for each day, guest, and add-on — not selected as the primary model

This works with the current one-scope redemption model, but multiplies documents and signing operations, makes group bookings cumbersome, and does not provide the requested single credential for multi-day or group admission. MajikEvent may still issue separate linked credentials when attendees need to arrive independently.

## 5. Event-entry@1 signed claim model

The profile identifier and descriptor version remain `event-entry@1`. The event profile validator accepts either the existing basic event claims or the complete entitlement-bearing shape below. If any entitlement field is supplied, `attendanceMode`, `access`, and `partySize` are required together; partial entitlement sets are invalid.

The following is the conceptual TypeScript shape. Exact public names and overloads may be refined in the implementation plan, but the distinctions and semantics are requirements.

```ts
type EventAttendanceMode = "in-person" | "online" | "hybrid";

type EventAccess =
  | {
      mode: "dates";
      timeZone: string; // signed IANA zone, fixed at issuance
      dates: readonly string[]; // unique YYYY-MM-DD calendar dates
    }
  | {
      mode: "sessions";
      sessionIds: readonly string[]; // stable MajikEvent session references
    };

type EventInclusionSource =
  | { mode: "included" }
  | { mode: "giveaway"; campaignRef?: string }
  | { mode: "paid-addon"; purchaseRef: string };

type EventInclusionRedemption =
  | { mode: "once" }
  | { mode: "per-date"; dates: readonly string[] }
  | { mode: "per-session"; sessionIds: readonly string[] };

interface EventTicketInclusion {
  inclusionId: string;
  itemRef: string;
  quantity: number;
  source: EventInclusionSource;
  redemption: EventInclusionRedemption;
}

interface EventTicketEntitlementProfileData {
  eventId: EventId;
  scheduleRevisionAtIssue: number;
  attendanceMode: EventAttendanceMode;
  access: EventAccess;
  partySize: number;
  admissionClass?: string;
  section?: string;
  gateId?: string;
  seatAssignments?: readonly string[];
  inclusions?: readonly EventTicketInclusion[];
}
```

### 5.1 Attendance mode and venue metadata

- `attendanceMode` is signed. It is an entitlement claim, not a visual preference.
- `EventVenue` becomes `EventVenueAddress | "online"`.
- The address-object representation remains unchanged for existing physical events.
- A virtual-only event may use the literal `"online"` in display metadata.
- A hybrid event may display its physical address while its signed `attendanceMode` indicates hybrid access. Online access is resolved by MajikEvent after successful verification; it is not embedded as a bearer URL or token.
- `EventMetadata.timeZone` remains display metadata. For date-based admission, signed `access.timeZone` is authoritative and immutable for that credential.
- Venue and other outer metadata remain unsigned, display-only, and excluded from the canonical ticket payload digest. The SDK must not use metadata to authorize admission or determine online access.

Because the current metadata validator is strict, older SDK versions may reject a new document whose venue is the string `"online"`. New SDK versions must continue to parse existing address-object metadata. This is a forward-compatibility limitation of the existing unversioned metadata shape, not a change to signed authenticity.

### 5.2 Date and session entitlements

- Date-based access uses canonical Gregorian calendar strings in `YYYY-MM-DD` form and an IANA time-zone identifier inside the signed claim.
- A date is interpreted in that signed zone, never in the scanner's or holder's device-local zone.
- Dates must be unique, sorted, non-empty, and bounded by documented profile limits.
- Session-based access uses stable, opaque session IDs defined by MajikEvent. The SDK validates their shape and uniqueness; authenticated event context determines whether the sessions belong to the event and remain eligible.
- A date or session list is an explicit allowlist. A later event date/session is not automatically added to already-issued tickets.
- Authenticated schedule context may report cancellation, replacement, or rescheduling, but cannot silently broaden a signed allowlist or extend the ticket's absolute `expiresAt`.
- If organizers need to change a ticket's entitlement, they issue a replacement ticket with a new ID and the existing signed supersession relationship unless a future separately specified amendment protocol is approved.
- A one-day event uses one date entry. Concerts, theatre, cinema, clubs, seminars, workshops, and conferences do not need separate ticket protocols merely because their event categories differ; those workflows remain MajikEvent responsibilities.

### 5.3 Party size and seating

- `partySize` is the total number of people admitted by the credential, including the primary attendee. It must be a positive bounded integer; `3` means the holder plus two guests.
- A successful admission redemption is atomic for the whole party. It does not admit one person at a time or leave a partial party balance.
- If attendees need to arrive separately, MajikEvent issues separate credentials linked to the same booking rather than weakening the group credential's atomicity.
- `seatAssignments`, when present, contains exactly `partySize` unique seat references. It is optional for general admission or standing areas.
- A single scan consumes one authorized date/session scope and admits the full party for that scope. The signed `partySize` is included in the corresponding redemption receipt.

### 5.4 Inclusions: complimentary, giveaway, and paid add-on

A ticket may carry an optional array of `inclusions`. Each entry is a signed grant to collect a catalogue item and has a stable `inclusionId` unique within the ticket, an opaque `itemRef`, a positive bounded `quantity`, an explicit acquisition source, and an explicit redemption schedule.

The source is one of:

| Source | Meaning |
| --- | --- |
| `included` | Complimentary item bundled with the admission ticket or package. |
| `giveaway` | Complimentary promotional, sponsor, or awarded item. An optional `campaignRef` links to the event campaign or award record. |
| `paid-addon` | Item purchased separately by the holder. A required `purchaseRef` identifies the paid order line or transaction record in the host system. |

These are not three different claim protocols. They are three acquisition paths for the same signed inclusion entitlement.

Inclusion redemption modes are:

- `once`: the stated quantity may be collected once;
- `per-date`: the stated quantity is available once for each listed date;
- `per-session`: the stated quantity is available once for each listed session.

For `per-date`, the ticket's signed access mode must be `dates` and every listed date must be in that access allowlist. For `per-session`, the signed access mode must be `sessions` and every listed session must be in that allowlist. This explicit mode match avoids inferring a session's date from incomplete profile data. For a per-date inclusion, the event access time zone governs its date boundaries. Quantity is the amount available per inclusion scope. A redemption consumes the full quantity atomically; partial collection is not part of this release.

The same model supports a free welcome kit, sponsor giveaway, meal package, merchandise bundle, or a separately paid workshop kit. MajikEvent decides prices, discounts, allocation, stock, payment state, and fulfillment. A `purchaseRef` is a linkage identifier, not payment proof. MajikEvent must verify settlement through its own trusted payment/order workflow before asking MajikTicket to issue a paid-add-on entitlement.

The inclusion grant is signed with the ticket. Metadata, item names, advertised prices, and catalogue descriptions do not create or change the grant. The verifier and redeemer use the signed `itemRef`, inclusion ID, quantity, source, and redemption scope.

Event-related freebies and add-ons use this event inclusion model rather than separate freebie and add-on claim formats. Existing `claim@1` remains unchanged for generic standalone collection claims that are not part of an event admission ticket.

## 6. Scoped redemption requirements

The current redemption store has one global usage counter per ticket. That cannot safely support a single ticket valid on multiple dates: a global one-use policy would block later dates, while a global maximum equal to the number of dates could allow every use to be consumed on the first date.

Introduce a generic, typed redemption scope. At minimum it must distinguish:

- the legacy unscoped ticket redemption;
- event attendance by date;
- event attendance by session;
- an inclusion redeemed once;
- an inclusion redeemed for a date;
- an inclusion redeemed for a session.

The scope key is derived from and checked against signed claims. A caller cannot invent a scope, change an inclusion ID, or select a date/session not authorized by the ticket. The scope is part of the consume request, persisted ledger record, idempotency comparison, and receipt.

The same ticket can have one independently consumed admission scope for each authorized date/session and independent collection scopes for each inclusion. By default, one admission redemption per authorized date/session admits the whole party. One inclusion redemption per authorized inclusion scope fulfills its full quantity.

The existing `TicketUsagePolicy` continues to govern how many times a scope may be consumed. For legacy profiles the only scope is the ticket itself, preserving current behavior. For `event-entry@1` entitlement-bearing tickets, the event profile exposes the allowed scopes and the usage policy is applied to the selected scope; inclusion scopes use their explicit one-redemption-per-scope rule. No profile may bypass the store's atomic quota enforcement.

## 7. Receipt and idempotency requirements

- Receipts identify the scope consumed, not merely the ticket ID.
- Admission receipts record the authorized date/session and full signed party size.
- Inclusion receipts record the inclusion ID, item reference, quantity fulfilled, and its once/date/session occurrence.
- The receipt binds the same ticket payload digest and authority identity as the existing receipt format.
- Scope and fulfillment details are authenticated by the receipt signature.
- The receipt format must be explicitly versioned when new required fields are introduced; existing receipt v1 remains verifiable.
- A retry with the same redemption ID and identical ticket, scope, and request returns the original receipt.
- Reusing a redemption ID with a different scope, item, quantity, or request digest is a conflict, not a new success.
- Concurrent attempts for the same ticket/scope are serialized by the store within its stated coordination boundary.
- A successful redemption on one date must not consume another date's scope or an unrelated inclusion scope.
- Receipt import/export and reconciliation preserve scope identity and reject conflicting records; they must not silently merge different scopes.

## 8. Profile and metadata compatibility

- The profile descriptor remains version `1`; the default registry registers one event-entry handler.
- The default registry registers one `event-entry@1` handler.
- Unknown critical profile versions continue to fail closed.
- The existing generic custom profile registry remains available.
- `EventTicketEntitlementProfileData` provides a strongly typed authoring shape for complete entitlements without adding a profile-version type parameter to common draft/document APIs.
- The event-entry `eventId` keeps the existing UUID authoring and 16-byte deterministic-CBOR representation.
- Other entitlement fields use the existing bounded, deterministic generic CBOR value rules unless an explicitly documented type-specific mapping is required.
- Existing `claim@1` and other built-in profiles are unchanged.
- No new top-level payload key is required for these profile claims. If implementation discovers that a common payload field or its security meaning must change, stop and produce a separate protocol-version design rather than quietly expanding MJKTIX V1.

## 9. MajikEvent integration boundary

MajikEvent owns event and organizer identity lifecycle; event categories and type-specific workflows; schedule, time zone, date/session catalogue, and signed context updates; venue details and online join authorization; seat maps/inventory, admission classes, gates, and booking allocation; catalogue items, inclusion definitions, stock, campaign/giveaway records, prices, paid order lines, payment settlement, refunds, and fulfillment; deciding whether a holder/booking may receive each entitlement; and mapping authenticated scanner/event/session context into MajikTicket's generic ports.

MajikTicket owns versioned event-entry claim definitions and strict validation; canonical signing and verification; generic admission and inclusion redemption scopes; atomic use accounting within the configured store boundary; signed scope-aware redemption receipts; and typed verification, eligibility, duplicate-redemption, exhaustion, and persistence outcomes.

MajikTicket must not import MajikEvent, depend on MajikEvent storage, query a payment provider, infer item value from metadata, or issue online-access secrets. MajikEvent composes MajikKey and MajikTicket and supplies trusted provider/resolver implementations.

## 10. Contest and award treatment

A contest entry is separate from an admission ticket. MajikTicket may authenticate a contest-entry credential through an application-defined profile or a future dedicated profile if real use cases justify it. It does not implement contest rules, judging, scoring, ballots, random draws, or winner selection.

When an organizer awards a prize, the prize can be represented as a giveaway inclusion on an event ticket or as a separately issued generic claim credential. The organizer's contest system remains responsible for proving the award decision before credential issuance.

## 11. Security and operational constraints

- Security-relevant entitlements are signed; outer metadata remains display-only.
- Date interpretation uses the signed IANA time zone and rejects invalid calendar dates, unknown zones, duplicates, and malformed IDs.
- Schedule context is authenticated by the host's configured resolver; scanner-supplied event/session IDs are not trusted merely because they are present in a request.
- Item, purchase, campaign, and session references are opaque bounded values. They must not contain private credentials, payment data, or reusable access secrets.
- A paid-add-on inclusion attests that the trusted issuer granted the entitlement. It does not independently prove payment settlement.
- Party admission and inclusion quantity are atomic per scope. No claim is made that disconnected stores prevent duplicate redemption globally.
- A receipt is evidence of a store-recorded redemption within that store's coordination scope, not proof of physical identity or payment settlement.
- Parsing remains distinct from authenticating; metadata refresh remains opt-in and does not authorize entitlements.

## 12. Validation and acceptance

Tests must cover legacy event-entry claim acceptance; event-entry@1 entitlement validation and complete-shape enforcement, canonical CBOR and JSON round trips; attendance modes and venue metadata; date/time-zone validation and explicit allowlists; session allowlists and authenticated context mismatches; party-size limits and atomic admission; seat assignment uniqueness; all inclusion sources and required purchase references; quantity boundaries; once/per-date/per-session collection; inclusion-scope subset checks; independent attendance and inclusion consumption; idempotency, scope substitution, concurrency, signed receipt verification, and receipt reconciliation; legacy ledger/receipt compatibility; offline operation and the stated same-store boundary; and absence of dependencies on MajikEvent, payment SDKs, or online access systems.

Every implementation PR must run the repository's applicable maintainer validation commands:

```powershell
npm run typecheck
npm test
npm run build
npm run test:package
```

Run `npm run test:integration` as well where the PR affects the live metadata transport or the shared full-suite gate. This work does not freeze the protocol, constitute an independent security audit, certify payment settlement, or guarantee cross-device global duplicate prevention.
