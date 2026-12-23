# Authority Updates and Ticket Amendments

**Status:** The Phase 6 V1 authority-record formats, validation, and trust lifecycle are implemented in PR #26. This guide documents the boundary between signed authority-context changes, immutable ticket documents, cancellation/revocation, and future ticket-scoped amendments.

## 1. Design decision

A finalized `.mjktix` ticket is immutable. Do not append signatures, replace its Majik Signature envelope, recompute its seal, or rewrite its CBOR file to reflect a later event date.

Use separate signed records for post-issuance changes:

1. **Authority-context update:** changes current authority-domain state, such as an event schedule. It affects tickets referencing that context but does not rewrite any ticket.
2. **Ticket amendment:** a future, separately signed record that changes only explicitly allow-listed claims on one ticket. It references the original ticket digest and the prior amendment digest.
3. **Replacement ticket:** a new ticket document with a new ticket ID and a signed relationship to the prior ticket.
4. **Status record:** an authenticated cancellation or revocation signal. It does not rewrite a ticket or masquerade as a schedule change.

These records are append-only. The original ticket remains available for audit and historical verification.

## 2. Generic authority model and package boundary

MajikTicket is generic across event entry, queues, boarding, reservations, claims, and access passes. Its mandatory signer role is **authority**. A ticket authority is the organization or scoped entity that authorizes the entitlement. The **issuer** is the distinct actor responsible for a specific ticket issuance; the issuer signature remains separately mandatory. Staff approvals are additional policy-governed signatures.

For an `EventTicket`, the dedicated MajikEvent event-owner key fulfills the generic authority signer role. For a queue ticket, the authority could be a queue operator; for a boarding pass, a carrier or transport operator; for a reservation, the service or resource operator.

MajikTicket defines generic ports such as:

- `TicketAuthorityProvider`: resolves authority identity, key descriptors, authenticated policy / signer roster, and authority signing operations.
- `AuthorityContextResolver`: resolves an authenticated, versioned context snapshot and reports its freshness / chain status.
- `SignerProvider`: resolves issuer / staff signer identities and requests signing without exporting private keys.

MajikEvent composes MajikKey and MajikTicket and implements these ports. MajikTicket must not import MajikEvent, including type-only imports. Event-specific schedule types and organizer workflows belong in MajikEvent; generic ticket parsing, signing policy evaluation, profile validation, amendment validation, and redemption belong in MajikTicket.

## 3. Event rescheduling without ticket reissuance

A postponement or date/time change to the same underlying event should preserve the same permanent UUIDv4 `eventId`. The event ID is generated when the event is created and is independent of the active operational signing key. Operational keys may rotate through an authenticated transition chain without changing the event ID. The generic `authorityId` remains a separate identifier for the organizer / authority principal. The organizer should not create a new MajikEvent merely because the date changed. See the normative [MJKTIX specification](../MJKTIX_SPEC.md), §§7.8 and 9.6, for event identity and update-chain requirements.

MajikEvent should expose a future reschedule/update operation that:

1. Loads the existing event identity and current schedule revision.
2. Creates a new schedule-amendment record, not a modified event or ticket file.
3. Increments the schedule revision monotonically.
4. Binds the new revision to the previous revision and previous record digest.
5. Records issue time, effective time, the new schedule (start/end/time zone and other explicitly supported schedule fields), and an optional reason or public notice.
6. Signs the amendment with the trusted event-authority key. Additional staff co-signatures follow the authenticated event policy.
7. Retains prior history and distributes the amendment or a verifiable chain / checkpoint to ticket verifiers.

Conceptual record:

~~~ts
interface EventScheduleAmendment {
  eventId: EventId; // UUIDv4 event occurrence identifier
  authorityId: string;
  scheduleRevision: number;
  previousRevision: number;
  previousAmendmentDigest: MajikHash;
  issuedAt: string;
  effectiveAt: string;
  change: {
    startsAt: string;
    endsAt?: string;
    timeZone: string;
    venue?: unknown;
  };
  reason?: string;
  proofs: AuthorityProofBundle;
}
~~~

This is an architectural sketch, not a frozen wire schema. `eventId` is UUIDv4; `previousAmendmentDigest` is an algorithm-tagged `MajikHash`. Exact timestamp rules, venue representation, co-signature policy, canonical record digest scope, domain-separation framing, and key-rotation behavior are Phase 1–2 decisions. The event authority key must be resolved from independently provisioned trust, not trusted from the amendment itself.

An event-entry ticket should identify the stable `eventId` and `scheduleRevisionAtIssue` in profile-specific claims. Mutable schedule fields such as current start/end time and venue should live in authenticated event context, not be duplicated as independently authoritative claims in every ticket. An issuance-time schedule snapshot retained for display or audit must be identified as historical, not as the current schedule. At verification, the MajikTicket verifier asks the injected authority-context resolver for the current authenticated event context. The resolver validates the amendment chain and exposes current schedule plus freshness / completeness state. MajikTicket does not parse or instantiate a MajikEvent object.

### What the verifier reports

- **Current:** a trusted update chain or checkpoint is available through the latest known revision.
- **Stale:** a valid older schedule is available, but freshness policy indicates it may not be current.
- **Missing:** no usable event context or required update is available.
- **Incomplete:** a revision gap or missing predecessor prevents complete validation.
- **Invalid:** signature, authority, digest link, revision sequence, or chain validation failed.

A disconnected scanner cannot know about a reschedule it has not received. Offline deployments must provision updated event context before gates open and show staleness rather than silently assuming the cached date is current.

A reschedule of the same event is appropriate when the underlying event, entitlement, organizer authority, and ticket promise remain the same. A genuinely different event or independent occurrence should receive a new event identity and, where necessary, replacement tickets.

## Phase 6 implementation notes

The Phase 6 V1 authority record layer uses deterministic CBOR and purpose-separated Majik Signature V2 records:

- An authority manifest carries its revision and predecessor digest, active authority signer and X25519 identity, signed roster snapshot, issuer delegations, exact allowed metadata origins, freshness policy, and requested retention periods.
- The first manifest is trusted only through an independently provisioned root signer / authority identity. The bundle cannot bootstrap its own root.
- Later manifests require contiguous revisions, predecessor-digest continuity, signatures by the authority key active at issue time, and an external checkpoint where rollback detection is required.
- A key transition is scheduled with an `effectiveAt` value and proof of possession from the replacement authority key. The next manifest must use the new key after that effective time.
- Issuer-role proofs are checked against the authority-signed `ticket.issue` delegation in the exact roster/manifest revision pinned by the ticket, evaluated at the ticket's signed issuance time.
- Status snapshots are cumulative and revocations are terminal/immutable. Authority-context updates are separately signed, revision-linked, profile-scoped records; cancellation is explicit context state and is not conflated with ticket revocation.
- The trust service exposes exact HTTPS origin authorization, but does not perform network fetches. A future refresh adapter must independently enforce redirect, DNS/IP, private-network, timeout, content-type, and response-size restrictions.
- Receipt reconciliation collapses exact duplicates and reports identity, ordinal, digest, usage, validity, and history-gap conflicts. The sync service depends on an injected authenticated transport; MajikTicket does not ship a cloud endpoint or LAN protocol.

Key generation and backup are handled by Majik Key or a host-provided protected key manager. Private keys, seeds, mnemonics, and recovery phrases are never serialized into authority records. A compromised root key cannot authorize its own recovery: operators must re-provision a replacement trust anchor and checkpoint out of band. Existing offline scanners remain exposed until they receive the new trust state.

## 4. The expiry boundary

An event schedule amendment **must not** override a ticket's signed absolute `validity.expiresAt`. Event context and ticket validity are separate claims.

For event-ticket issuance, `expiresAt` should be the last permitted admission instant, including an explicit end-of-event / operational grace period. It should not automatically be set to the original event start time. This allows ordinary postponements within the already signed validity window without touching ticket files.

If the new schedule is within the ticket's signed validity interval, the original ticket remains usable under the updated event context. If the new schedule is beyond `expiresAt`, the ticket is expired and must not be accepted merely because the event was rescheduled.

**Initial V1 decision:** issue a replacement ticket for only the affected tickets, with a new ticket ID and a signed `supersedesTicketId` / replacement relationship. The original remains immutable and auditable. This is the conservative, implementable baseline while Majik Signature's archival verification and signature-expiry semantics are confirmed.

## 5. Future ticket-scoped amendment facility

A later MJKTIX version may add a separate `TicketAmendment` record to cover narrow changes without replacement. Expiry extension is the first candidate, but it must not be implemented by modifying the original ticket.

A ticket amendment must bind the original `ticketId`, exact base-ticket digest, monotonic amendment sequence, previous amendment digest (or an explicit genesis value), issue/effective timestamps, exact allow-listed field changes, and an authority signature plus any additional signatures required by the ticket's authenticated amendment policy.

The original ticket should define whether amendments are disabled or which exact fields may be amended. The initial candidate allowlist is limited to an extension of `validity.expiresAt`; it must not silently change ticket identity, profile entitlement, usage allowance, holder binding, issuer identity, or signer policy. Any change that broadens the actual entitlement should use a replacement ticket.

Before expiry amendments can be frozen, the protocol must establish how Majik Signature validates original proofs after their `validUntil`, how amendment proofs bind the original ticket digest, and whether archival timestamp evidence is sufficient. If the original signature proof cannot be reliably validated for the amended validity horizon, retain the replacement-ticket behavior.

## 6. Cancellation, revocation, and redemption remain separate

- **Reschedule:** a new signed authority-context revision; same event ID and same tickets.
- **Cancellation:** a signed authority-status record that marks the event cancelled; no ticket rewrite.
- **Ticket revocation:** a signed ticket-status record scoped to the ticket or ticket set.
- **Redemption:** a durable ledger operation; no ticket rewrite.
- **Replacement:** a new ticket with a new ID and an authenticated supersession relationship.
- **Ticket amendment:** a future separate document with a strict field allowlist; never an in-place edit.

A reschedule does not undo a prior redemption, cancel an individual ticket, or automatically extend its expiration.

## 7. Security and operational requirements

- Verify every update against an independently trusted authority key.
- Bind update type, authority ID, event ID (for event-specific updates), revision, predecessor digest, and timestamps into the signed statement.
- Reject duplicate revisions, unexpected predecessor digests, revision rollback, and ambiguous forks; do not silently choose one branch.
- Use a trusted checkpoint / high-water mark where possible so an offline verifier can detect replay of an older valid chain.
- Report freshness and the last accepted revision in verification results.
- Keep update distribution optional at protocol level, but make delivery operationally mandatory for deployments that need current offline event information.
- Keep private keys, seeds, and reusable secrets out of ticket and amendment records.
- A signed update proves authorization of the update content, not that every attendee or scanner has received notice.
- Cloud distribution and synchronization may be adapters; they are not required by the core protocol.

## 8. Implementation status and deployment responsibilities

The generic V1 authority-record and trust lifecycle is implemented: signed manifests and key transitions, root-pinned trust-bundle validation, issuer delegation, cumulative ticket-status snapshots, profile-scoped authority-context chains, and transport-neutral redemption-receipt reconciliation are delivered in Phase 6 (PR #26).

Deployments remain responsible for installing root anchors and rollback checkpoints out of band, protecting authority keys and backups, delivering fresh trust/status/context material to offline scanners, implementing authenticated transports, and enforcing retention policy. The core package does not provide a managed trust-distribution service or cloud/LAN transport.

V1 does not define a standalone ticket-amendment document. When a new schedule falls outside a ticket's signed expiry, issue a replacement ticket. A future amendment proposal must first satisfy the archival-verification, signature-expiry, strict-field-allowlist, and independent-verification requirements above.
