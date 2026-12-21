# MajikTicket

**A CBOR-first, offline-first ticketing protocol and TypeScript SDK for cryptographically verifiable tickets.**

MajikTicket is being designed to create, issue, distribute, parse, verify, present, and redeem portable ticket documents. It is intended for event entry, queue access, boarding and transport workflows, reservations, claim stubs, and other ticket-shaped entitlements.

The canonical binary file extension is **.mjktix**.

> **Project status: Phase 0 design baseline in progress.** This repository currently establishes product scope, protocol direction, file-format proposal, architecture, lifecycle, threat model, and development plan. Ticket issuance, signing, parsing, verification, redemption, and CLI operations are not yet implemented.

## Design goals

- Treat a ticket as a portable, verifiable authorization to perform a defined action, not as an event-only admission pass.
- Require a signature from the ticket's dedicated **MajikEvent event-owner key** on every finalized ticket.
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
| **Event owner** | Authority represented by the dedicated MajikEvent key. Its signature is mandatory on every ticket. |
| **Issuer** | Authenticated person, service, or organizational actor that issues a particular ticket. Its signature is independently required. |
| **Staff co-signer** | Additional event-authorized signer whose signature is required or optional under event policy. |
| **Holder** | Person or party presenting or using the ticket. A ticket may be bearer-based or holder-bound. |
| **Verifier** | Scanner or application that parses a ticket and evaluates authenticity and policy. |
| **Redeemer** | Verifier that also records consumption against a durable redemption ledger. |
| **Ticket profile** | Typed interpretation of ticket-specific claims, such as event entry, queue position, boarding, or item claim. |

MajikEvent is a planned higher-level SDK that composes Majik Key and orchestrates event identity, team management, ticket issuance, and verification. MajikTicket should remain independently testable: it consumes narrow event-authority and signing-provider interfaces rather than importing the future MajikEvent package. This avoids a circular package dependency.

## Non-goals and security boundaries

MajikTicket is not, by itself, a ticket marketplace, payment processor, identity provider, certificate authority, trusted clock, physical access-control controller, airline reservation system, queue-management service, or cloud synchronization service.

Cryptographic verification can establish that authenticated claims and required signatures are valid under a verifier's independently configured trust policy. It cannot prove that a person owns a real-world identity, prevent copying of a bearer ticket, secure a compromised scanner, or create globally consistent redemption state across isolated offline devices.

Offline verification is a core requirement. Offline **single-use enforcement** is stateful: a verifier needs a durable local record of prior redemptions. Two independent scanners with no shared state cannot know that the same copied ticket has already been accepted by the other scanner. Deployments requiring a global redemption limit must use shared local state, pre-allocated per-scanner quotas, synchronization, or an online authority. Optional cloud services may improve coordination, but the core protocol must not require them.

Parsing is not verification. Verification is not redemption. A valid signature does not prove that the ticket is unexpired, unrevoked, eligible for the current gate, or still has an unused redemption allowance.

## Planning documents

- [Master plan](MASTERPLAN.md)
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

## Initial security baseline

1. Every finalized ticket MUST include a valid event-owner signature from the event's designated MajikEvent key.
2. Every finalized ticket MUST include a separate ticket-issuer signature. Staff co-signatures follow the authenticated policy snapshot.
3. A holder signature is not required unless the issuer explicitly enables recipient acceptance.
4. The event-owner public key must be trusted independently of the ticket. An embedded public key is not a trust anchor by itself.
5. The ticket's signed validity interval and usage policy are immutable claims. Every ticket MUST carry an absolute expiresAt.
6. Redemption counts and replay detection are mutable operational state and MUST NOT be represented by rewriting the signed ticket.
7. Each required signer must satisfy the exact algorithm requirements fixed by event policy. Partial hybrid signatures and silent fallback are not accepted.
8. Every finalized ticket requires a Majik Signature envelope seal and a separate event-owner-signed finalization attestation over the sealed envelope.
9. Private keys, seeds, mnemonics, recovery phrases, passphrases, unlocked key exports, and reusable secrets MUST never be serialized into .mjktix files.
10. Unknown protocol versions, unsupported critical extensions, malformed CBOR, and unsupported signature requirements fail closed. No downgrade retry is permitted.

These are proposed design requirements for the first protocol generation. Exact TypeScript contracts, Majik Signature adapter behavior, and wire-level details remain subject to the roadmap phase gates.

## Proposed package and CLI

- npm package: @majikah/majik-ticket
- CLI executable: mjktix
- Secondary executable alias: majik-ticket
- Canonical ticket file: .mjktix
- Proposed media type: application/vnd.majikah.mjktix (proposal only; registration status is not asserted)

## Development status

The first implementation phase will define the TypeScript domain model, public API, provider ports, protocol handler contracts, validators, error model, and Commander command surface. Deterministic-CBOR encoding, cryptographic issuance, verification, local redemption storage, and command execution will follow as separate roadmap phases.

No command or API should claim an operation succeeded until its underlying service has completed and its result has been checked.
