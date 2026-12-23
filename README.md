# MajikTicket

**A CBOR-first, offline-first ticketing protocol and TypeScript SDK for cryptographically verifiable tickets.**

MajikTicket is being designed to create, issue, distribute, parse, verify, present, and redeem portable ticket documents. It is intended for event entry, queue access, boarding and transport workflows, reservations, claim stubs, and other ticket-shaped entitlements.

The canonical binary file extension is **.mjktix**.

> **Project status:** Phases 0–6 are delivered. Phase 6 authority manifests, root-pinned trust lifecycle, issuer delegation, revocation/context chains, and conflict-aware receipt synchronization were merged in [PR #26](https://github.com/Majikah/majik-ticket/pull/26) on 2026-12-23. Phase 7 is in progress; Batch 1 adds event-owner isolation, event-scoped eligibility, payload/proof substitution, signed-expiry tampering, holder-bound presentation, and explicit bearer-copy limitation tests. Concrete LAN/cloud transports, protected key backup, and retention enforcement remain deployment integrations. The maintainer-validated runtime baseline is Node.js `>=22.12.0`; no additional JavaScript runtimes are claimed. Parsing is distinct from cryptographic verification, and verification is distinct from redemption.

## Design goals

- Treat a ticket as a portable, verifiable authorization to perform a defined action, not as an event-only admission pass.
- Require a mandatory ticket-authority signature on every finalized ticket; for an event ticket, MajikEvent's dedicated event-owner key fulfills that role.
- Require a separate ticket-issuer signature, with policy-controlled additional staff co-signatures.
- Make recipient acceptance optional by default and mandatory when an issuer's policy requires it.
- Support one-time redemption, a fixed redemption count, and repeated use within a bounded validity period.
- Require every finalized ticket to have a definite absolute expiration time.
- Use Majik Key for key identity and management and Majik Signature for cryptographic operations through narrow adapters.
- Support issuer-selected multi-algorithm signature requirements, including supported hybrid classical / post-quantum profiles.
- Use Majik Signature envelope sealing and signature expiration without confusing cryptographic signature validity with ticket validity.
- Use deterministic CBOR as the normative .mjktix representation; retain JSON for authoring, inspection, and tooling.
- Keep verification and locally coordinated redemption usable without a cloud service or mandatory network connection.
- Use explicit protocol handlers, strict version dispatch, bounded parsing, and fail-closed behavior.
- Keep ticket profiles extensible so event, queue, boarding, reservation, claim, and future ticket types share one protocol foundation.
- Provide a Commander-based CLI that delegates to the same library services as the TypeScript API.

## Scope and terminology

| Concept | Meaning |
|---|---|
| **Ticket authority** | The organization or scoped authority that authorizes the ticket entitlement. Its authority-role signature is mandatory on every finalized ticket. |
| **Event owner** | For an event-entry ticket, the organizer represented by the event-scoped MajikEvent key. This key fulfills the generic ticket-authority signer role. |
| **Issuer** | Authenticated person, service, or organizational actor that issues a particular ticket. Its signature is independently required and distinct from the authority signature. |
| **Staff co-signer** | Additional authority-authorized signer whose signature is required or optional under authority policy. |
| **Holder** | Person or party presenting or using the ticket. A ticket may be bearer-based or holder-bound. |
| **Verifier** | Scanner or application that parses a ticket and evaluates authenticity and policy. |
| **Redeemer** | Verifier that also records consumption against a durable redemption ledger. |
| **Ticket profile** | Typed interpretation of ticket-specific claims, such as event entry, queue position, boarding, or item claim. |

MajikEvent is a planned higher-level SDK that composes Majik Key and MajikTicket to provide event-scoped identity, team management, ticket issuance, event updates, and organizer workflows. MajikTicket defines generic `TicketAuthorityProvider` and authority-context resolver ports; MajikEvent implements those ports. MajikTicket must never import MajikEvent, including type-only imports. The dependency direction is **MajikEvent → MajikTicket**. Event-specific schedule behavior stays in MajikEvent, while ticket serialization, proof validation, policy evaluation, ticket amendments, and redemption remain in MajikTicket.

## Authority updates and event rescheduling

A finalized `.mjktix` document is immutable. A normal event postponement or date change should not create a new MajikEvent or require every ticket to be reissued. MajikEvent will publish a separately signed, append-only event-schedule amendment tied to the same permanent `eventId`, with a monotonic revision and a digest link to the previous revision. Ticket verifiers resolve the current authenticated event context through an injected authority-context interface. Existing tickets remain associated with the same event and their original signatures remain untouched.

The event update cannot silently extend a ticket's mandatory `expiresAt`. Ticket expiry should cover the intended admission window, including a reasonable end/grace period. If the rescheduled event moves beyond that signed expiry, the conservative V1 behavior is to issue a replacement ticket for only the affected ticket(s), linked to the original. A future, separately signed ticket-amendment record may support narrowly allow-listed expiry extensions. In no case should signatures be appended to or replaced inside an already-finalized `.mjktix` file. See [Authority updates and amendments](docs/AUTHORITY_UPDATES.md).
## Identity and digest conventions

EventTicket uses a stable UUIDv4 `eventId`, and each ticket receives its own UUIDv4 `ticketId` before signing. The generic `authorityId` remains separate. Content digests and public-key fingerprints reuse Majik Signature's algorithm-tagged `MajikHash` format; the existing `MajikKey.fingerprint` is not silently reinterpreted as that format. See [Identity, identifiers, and crypto-agile hashing](docs/IDENTITY_AND_HASHING.md).

## Non-goals and security boundaries

MajikTicket is not, by itself, a ticket marketplace, payment processor, identity provider, certificate authority, trusted clock, physical access-control controller, airline reservation system, queue-management service, or cloud synchronization service.

Cryptographic verification can establish that authenticated claims and required signatures are valid under a verifier's independently configured trust policy. It cannot prove that a person owns a real-world identity, prevent copying of a bearer ticket, secure a compromised scanner, or create globally consistent redemption state across isolated offline devices.

Offline verification is a core requirement. Offline **single-use enforcement** is stateful: a verifier needs a durable local record of prior redemptions. Two independent scanners with no shared state cannot know that the same copied ticket has already been accepted by the other scanner. Deployments requiring a global redemption limit must use shared local state, pre-allocated per-scanner quotas, synchronization, or an online authority. Optional cloud services may improve coordination, but the core protocol must not require them.

Parsing is not verification. Verification is not redemption. A valid signature does not prove that the ticket is unexpired, unrevoked, eligible for the current gate, or still has an unused redemption allowance.

## Planning documents

- [Master plan](MASTERPLAN.md)
- [Phase 1 execution plan](docs/PHASE_1_PLAN.md)
- [Phase 3 execution plan](docs/PHASE_3_PLAN.md)
- [Phase 4 execution plan](docs/PHASE_4_PLAN.md)
- [Phase 5 execution plan](docs/PHASE_5_PLAN.md)
- [Phase 6 execution plan](docs/PHASE_6_PLAN.md)
- [Phase 7 execution plan](docs/PHASE_7_PLAN.md)
- [Offline verification integration guide](docs/OFFLINE_VERIFICATION.md)
- [Roadmap](ROADMAP.md)
- [Development and security checklist](CHECKLIST.md)
- [Contributor guide](CONTRIBUTING.md)
- [Phase 0 design decisions](docs/PHASE_0_DECISIONS.md)
- [Proposed API surface](docs/API_SURFACE.md)
- [Architecture](docs/ARCHITECTURE.md)
- [Ticket lifecycle](docs/TICKET_LIFECYCLE.md)
- [Threat model](docs/THREAT_MODEL.md)
- [CLI design](docs/CLI.md)
- [MJKTIX document and container specification](MJKTIX_SPEC.md)
- [Authority updates and amendments](docs/AUTHORITY_UPDATES.md)
- [Identity, identifiers, and crypto-agile hashing](docs/IDENTITY_AND_HASHING.md)

## Initial security baseline

1. Every finalized ticket MUST include a valid ticket-authority signature. For the event-entry profile, the dedicated MajikEvent event-owner key fulfills this mandatory authority role.
2. Every finalized ticket MUST include a separate ticket-issuer signature. Staff co-signatures follow the authenticated policy snapshot.
3. A holder signature is not required unless the issuer explicitly enables recipient acceptance.
4. The authority public key must be trusted independently of the ticket. An embedded public key is not a trust anchor by itself.
5. The ticket's signed validity interval and usage policy are immutable claims. Every ticket MUST carry an absolute expiresAt.
6. Redemption counts and replay detection are mutable operational state and MUST NOT be represented by rewriting the signed ticket.
7. Each required signer must satisfy the exact algorithm requirements fixed by authority policy. Partial hybrid signatures and silent fallback are not accepted.
8. Every finalized ticket requires a Majik Signature envelope seal and a separate authority-signed finalization attestation over the sealed envelope.
9. Private keys, seeds, mnemonics, recovery phrases, passphrases, unlocked key exports, and reusable secrets MUST never be serialized into .mjktix files.
10. Unknown protocol versions, unsupported critical extensions, malformed CBOR, and unsupported signature requirements fail closed. No downgrade retry is permitted.

The V1 issuance, consumer-verification, and authority-trust lifecycle services are implemented in the SDK. A verifier still depends on the host to provision its root trust anchor and rollback checkpoint out of band, authenticate status and authority-context data, configure the expected event / gate, authenticate holder presentation, and provide a trustworthy clock. Offline bearer tickets remain copyable; redemption coordination is a separate stateful control. Deployment integration responsibilities and release-security gates are documented in the roadmap and threat model.

## Proposed package and CLI

- npm package: @majikah/majik-ticket
- CLI executable: mjktix
- Secondary executable alias: majik-ticket
- Canonical ticket file: .mjktix
- Proposed media type: application/vnd.majikah.mjktix (proposal only; registration status is not asserted)

## Development status

Phase 1 delivered the TypeScript domain model, public API, provider ports, protocol handler contracts, validators, error model, and Commander command shell. Phase 2 delivered the MJKTIX V1 deterministic-CBOR document boundary and maintainer validation on the declared Node.js runtime. Phase 3 delivered the Majik Key signing provider, immutable canonical issuance snapshots, authenticated-roster resolver boundary, multi-party proof collection, Majik Signature V2 envelope policy/seal, and separate authority finalization attestation (PRs #18–#20); PR #21 added comprehensive lifecycle E2E coverage. Phase 4's V1 verifier was merged in PR #22. It verifies every finalized proof against independently resolved public-key descriptors and returns typed authenticity / eligibility outcomes. Phase 6's root-pinned authority manifests, key transitions, issuer delegation, signed status/context chains, receipt reconciliation, and transport-neutral sync service were merged in PR #26. The host still provisions root trust and checkpoints out of band, authenticates status and event context, and configures scanner-side eligibility. The operational CLI, optional metadata refresh, fuzzing, and remaining release-security gates are part of Phase 7. Cross-device global single-use remains impossible across disconnected offline ledgers without an explicit coordination mechanism.

No command or API should claim an operation succeeded until its underlying service has completed and its result has been checked.
