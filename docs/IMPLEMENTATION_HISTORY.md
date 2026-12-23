# MajikTicket Implementation History and Accepted Decisions

This document preserves the design decisions and delivery context from the completed phase plans. It is historical: use [ROADMAP.md](../ROADMAP.md) for current phase status and [CHECKLIST.md](../CHECKLIST.md) for open implementation and release gates.

The historical phase plans were consolidated here to avoid maintaining multiple documents that repeated the same goals, status summaries, and deferred-work lists. Their technical requirements remain in the focused references linked below.

## Delivery history

| Phase | Delivery | What was established |
| --- | --- | --- |
| 0 — Design foundation | PRs [#1](https://github.com/Majikah/majik-ticket/pull/1)–[#4](https://github.com/Majikah/majik-ticket/pull/4) | Product scope, terminology, authority/issuer/staff/holder separation, MajikEvent composition boundary, UUIDv4 and MajikHash conventions, lifecycle, offline constraints, threat model, and initial MJKTIX direction. |
| 1 — Domain model and API | [PR #5](https://github.com/Majikah/majik-ticket/pull/5) | Typed ticket/profile model, branded identifiers, provider and resolver ports, typed outcomes/errors, package structure, and CLI routing scaffold. |
| 2 — V1 document and CBOR | PRs #6–#17 | MJKTIX V1 document model, canonical payload, strict deterministic-CBOR mapping and dispatch, JSON normalization, digest vectors, typed display metadata, immutable metadata replacement, parser limits, and portable fixed-byte vectors. |
| 3 — Issuance | PRs #18–#20 | Majik Key signing provider, immutable issuance snapshot, mandatory authority and issuer signatures, staff and holder proof policy, envelope seal, and separate authority finalization attestation. |
| 4 — Consumer verification | [PR #22](https://github.com/Majikah/majik-ticket/pull/22) | Canonical-payload and proof verification, independent trust/resolver boundaries, time/status/context/holder/eligibility outcomes, and offline verification behavior. |
| 5 — Durable redemption | [PR #25](https://github.com/Majikah/majik-ticket/pull/25) | Durable same-host file ledger, atomic usage accounting, signed receipts, exact-retry idempotency, receipt import/export, integrity validation, and checkpoint-aware restore. |
| 6 — Authority trust lifecycle | [PR #26](https://github.com/Majikah/majik-ticket/pull/26) | Root-pinned trust bundles, signed manifests and status/context records, roster/key history, scheduled key transitions, issuer delegation, and transport-neutral receipt reconciliation. |
| 7 — Adversarial security batch 1 | [PR #27](https://github.com/Majikah/majik-ticket/pull/27) and [PR #28](https://github.com/Majikah/majik-ticket/pull/28) | Event/organizer isolation, missing scanner context behavior, cross-ticket payload/proof substitution, holder-key mismatch, exact expiry/tampering, and documented bearer-copy limits. |
| 7 — SDK-backed CLI workflows | [PR #30](https://github.com/Majikah/majik-ticket/pull/30) | Draft validation, single-invocation issuance, explicitly unverified inspection, service-backed verification/redemption, host-provider contract, stable output/exit behavior, redemption-attempt persistence, and package export/runtime smoke tests. |
| 7 — Explicit metadata refresh | [PR #31](https://github.com/Majikah/majik-ticket/pull/31) | Authority-scoped explicit refresh service, strict metadata-response validation, original-snapshot fallback, and Node-only pinned HTTPS GET transport with DNS/TLS/response-bound controls. |
| 7 — Resumable issuance and CLI hardening | [PR #33](https://github.com/Majikah/majik-ticket/pull/33) | Public-evidence-only session export/restore with current trust and signature revalidation; persistent `issue`/`cosign`/`finalize`; local ledger diagnostics/export; explicitly unverified trust-bundle inspection; six-profile lifecycle round-trips; and bounded malformed-CBOR mutation coverage. Remaining deployment, live-network, trust-import, anti-clone, fuzzing, and release gates remain open. |

## Accepted design decisions

### One generic ticket protocol

MajikTicket is not restricted to event admission. Its shared document and lifecycle model supports event, queue, boarding, reservation, claim, and access profiles. Profile-specific rules are layered over shared identity, proof, expiry, trust, and redemption invariants.

### Separate authority and actor roles

The ticket authority owns or controls the entitlement. The issuer authorizes a particular ticket. Staff co-signers satisfy the authority's additional policy. A holder may accept a ticket when the configured policy requires it. These roles and their proof purposes are distinct; one key must not satisfy multiple required roles unless an explicit authenticated policy allows the overlap.

### MajikEvent composes MajikKey and MajikTicket

MajikTicket defines generic authority, roster, holder, status, context, and trust ports. It does not import MajikEvent, including type-only imports. MajikEvent owns event identity, schedule semantics, and organizer workflows and implements the relevant ports.

### Independent identities and digest representations

- `eventId` and `ticketId` are separate CSPRNG-backed UUIDv4 identifiers.
- `eventId` is independent of authority identity and signing-key fingerprints. It remains stable across ordinary rescheduling and operational-key rotation for the same event occurrence.
- `authorityId` identifies the authority/principal and may govern multiple events.
- Digest-valued fields and public-key fingerprints use Majik Signature's algorithm-tagged `MajikHash` representation; a MajikKey fingerprint is not silently reinterpreted as a MajikHash.
- Digest scopes use canonical bytes and purpose-specific domain separation. A complete-document digest must not be embedded in the document it hashes.

See the normative [MJKTIX specification](../MJKTIX_SPEC.md), especially §§5.1, 7.8, and 9.5–9.6, for the accepted identity, fingerprint, and digest rules.

### Immutable ticket claims and definite expiry

A finalized ticket is an immutable signed snapshot. Its `expiresAt` is mandatory and exclusive: the ticket is expired at or after that instant. Signature `validUntil` is a separate cryptographic constraint; V1 binds required signature and attestation validity to the ticket expiry. A schedule update cannot extend it. V1 uses a replacement ticket with a new ID when the entitlement must outlive the original expiry.

Ticket amendments remain a future, separately signed protocol feature. They must never mutate the original ticket or append proofs to an existing finalized file. See [Authority updates](AUTHORITY_UPDATES.md).

### Bearer and holder-bound tickets are different guarantees

- A bearer ticket authenticates its signed claims but does not authenticate a presenter or physical device. Its bytes are copyable.
- A bound-holder ticket requires an authenticated presenter fingerprint matching the ticket's holder-key binding.
- Holder binding is to a key, not to a physical device; a copied or cloned private key remains usable wherever it is available.
- Holder acceptance proves control/acceptance under the configured holder key. It does not establish legal identity.

### Offline verification and redemption have bounded coordination

Core parsing and cryptographic verification do not fetch network resources. Hosts provide independently authenticated trust, roster, status, context, clock, holder, and eligibility data. Missing or stale required evidence is indeterminate, never an implicit pass.

The durable reference redemption store coordinates cooperating processes on the same host/local filesystem. Disconnected scanners with independent ledgers cannot enforce a single global count. Phase 6 receipt reconciliation exchanges evidence but does not create continuous real-time coordination or retroactively prevent two disconnected scanners from accepting a bearer copy.

See [Offline verification](OFFLINE_VERIFICATION.md), [Ticket lifecycle](TICKET_LIFECYCLE.md), and [Threat model](THREAT_MODEL.md).

### Display metadata is not authorization data

Display metadata is outside the signed payload and may be replaced without changing ticket claims or proof bytes. A refresh URL is an unsigned hint, not proof of an official source. Fetching is opt-in and must use independently trusted origin policy and strict network/input limits. Metadata cannot change validity, status, signer policy, event identity, or redemption outcomes.

See [Display metadata](DISPLAY_METADATA.md).

## Validation and non-claims

Phase delivery records and maintainer validation statements are summarized only where they were explicitly recorded in the repository's prior plans. This history does not claim that every open checklist item has passed, that the package has been published, that MJKTIX V1 has been frozen, or that the implementation has undergone an independent security audit.

Current unfinished work is tracked in [Phase 7 plan](PHASE_7_PLAN.md), [ROADMAP.md](../ROADMAP.md), and [CHECKLIST.md](../CHECKLIST.md).
