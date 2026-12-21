# MajikTicket Master Plan

**Status:** Phase 0 design baseline proposed; runtime implementation has not started  
**Canonical extension:** .mjktix  
**Proposed package:** @majikah/majik-ticket  
**Proposed CLI:** mjktix

## 1. Vision

Build a reusable, offline-first TypeScript / JavaScript ticket protocol and SDK for issuing, distributing, verifying, presenting, and redeeming portable cryptographically authenticated tickets.

MajikTicket should support event admission without being limited to events. The same core should represent a right to enter a venue, claim a queue position, board a journey, access a reservation, collect an item, or consume a defined service. A ticket is a signed, bounded authorization instrument. Its profile determines the meaning of its claims; its core protocol determines identity, validity, usage, signature, and verification semantics.

The cryptographic foundation is Majik Key plus Majik Signature. A planned MajikEvent SDK will compose Majik Key and MajikTicket to provide event-scoped identity, team management, issuer workflows, and event-level orchestration. Majikah maintains the SDK but must not be assumed to be the issuer or a universal authority for tickets.

## 2. Product principles

- **Offline-first:** creating, parsing, verifying, and locally redeeming tickets must not require a Majikah cloud service.
- **Event-root authenticated:** every finalized ticket requires the event's designated MajikEvent key to sign the ticket payload. This is a non-optional protocol invariant.
- **Issuer authenticated:** every finalized ticket also requires a distinct ticket-issuer signature. The event-owner proof and issuer proof represent different responsibilities and cannot silently substitute for one another.
- **Policy-governed team signing:** an event may require selected staff members, all members of a designated signer group, or a threshold of eligible staff. The ticket contains an authenticated policy snapshot or reference sufficient for deterministic verification.
- **Optional holder acceptance:** a ticket may be a bearer instrument or be bound to a holder. Recipient acceptance is optional by default and can be made mandatory by policy.
- **Explicit use limits:** a ticket may allow one redemption, a fixed number of redemptions, or repeated use during its validity. A ticket's usage policy is immutable; actual use counts live in redemption state.
- **Definite expiry:** every finalized ticket has an absolute UTC expiration. A relative duration is only an authoring convenience and must be normalized before signing.
- **Cryptographic agility:** algorithm identifiers and exact required signer algorithms are explicit. The SDK delegates primitives to Majik Signature and must not implement algorithms itself.
- **CBOR-first:** the normative .mjktix file is one strict deterministic-CBOR document. JSON is an inspection / authoring representation, not an alternative interpretation of the signed binary format.
- **Immutable issuance:** a finalized ticket is never edited in place. Cancellation, revocation, replacement, redemption, and amendment are represented through separate authenticated records or documents.
- **Separation of concerns:** parsing, cryptographic verification, eligibility evaluation, and stateful redemption are distinct operations.
- **Fail closed:** unknown versions, unsupported critical extensions, incomplete required signer sets, invalid algorithm sets, ambiguous encodings, and stale or untrusted trust inputs must not be accepted.
- **Privacy by default:** use opaque identifiers and public verification material only. Do not require names, email addresses, or other personal information for cryptographic validity.
- **No cloud lock-in:** remote ticket storage, distribution, revocation feeds, analytics, and cross-device synchronization may be optional integrations, never mandatory dependencies of the core format.

## 3. Domain model

### 3.1 Event authority

An event authority is a cryptographic identity scoped to one event or event-like issuer context. The planned MajikEvent class creates or imports this identity through Majik Key. Each event should have a dedicated event signing key or key set; an event must not expose its seed or private key through ticket APIs or serialized files.

The event-owner key has two responsibilities:
1. Sign every ticket's canonical payload as the mandatory event-owner signer.
2. Authorize the event's issuer / staff roster and signing policy, either directly or through a versioned event manifest.

The event-owner public key must be provisioned to verifiers independently (for example through trusted event setup, QR / NFC enrollment, an organizer trust bundle, or a previously trusted event manifest). A ticket cannot establish trust in its own event key merely by embedding that key.

Event-key rotation, recovery, and delegation must preserve an auditable chain from the previously trusted event identity. The exact event-manifest and key-transition format is a Phase 1 / Phase 2 design gate.

### 3.2 Issuer

The issuer is the authenticated actor that authorizes a particular ticket issuance. It may be an organizer, staff member, service account, box-office operator, or authorized integration. The issuer signs in the issuer role and must be distinct from the event-owner signer key in the initial security baseline.

The issuer's public key and role must be authorized by the event owner. The verifier must not trust a self-declared issuer key from the ticket. A ticket may carry the public signer descriptor as a hint, but its authorization must trace back to the independently trusted event key and authenticated roster / manifest.

### 3.3 Staff co-signers

Staff co-signers are additional event-authorized actors who approve a ticket issuance. Proposed policy modes include:
- **Event and issuer only:** no additional staff co-signature.
- **Explicit signers:** every signer ID in a configured required set must sign.
- **All in group:** every active signer in a named, versioned group must sign.
- **Threshold:** at least a defined number of distinct eligible members in a group must sign.

A signature counts for one signer identity and one declared purpose. Duplicate signatures, aliases, or one key used to satisfy multiple distinct signer identities must not inflate a threshold. A staff signature does not replace the event-owner or issuer signature.

The signer roster must bind stable signer IDs, public-key descriptors, roles, algorithm capabilities, authorization scope, and applicable validity periods. Its authority must ultimately derive from the event-owner trust anchor.

### 3.4 Holder and recipient acceptance

A ticket can be a bearer ticket or a holder-bound ticket.

- **Bearer:** possession of the ticket is sufficient for the holder dimension; no holder key or acceptance signature is required by default.
- **Bound:** the payload identifies an opaque holder reference and, where required, a public-key binding.
- **Acceptance required:** the holder signs a purpose-specific acceptance statement over the exact ticket digest. If acceptance is required before finalization, the holder's eligible key must be enrolled or bound before the signing policy is frozen.

Holder acceptance confirms acceptance of the exact ticket; it does not prove legal identity, prevent copying, or grant rights not present in the issuer-signed payload. Proof of possession and real-world identity verification are separate concerns.

### 3.5 Ticket and ticket profiles

The root domain object is MajikTicket. It represents a portable signed ticket with:
- Stable ticket ID and protocol / schema version.
- Event authority and event-policy context.
- Issuer identity and signer-policy snapshot.
- Ticket profile identifier and profile version.
- Issuance timestamp and validity interval.
- Explicit usage / redemption policy.
- Optional holder binding and recipient-acceptance policy.
- Public metadata and namespaced profile extensions.
- Signature proof bundle, seal, and finalization attestation.

Proposed typed profiles include:

| Profile | Typical claims | Intended action |
|---|---|---|
| Event entry | Event, venue, date, session, section, seat, gate, admission class | Enter a venue or session |
| Queue | Queue ID, service, sequence / claim number, priority class, issued slot | Claim or advance a place in a managed queue |
| Boarding | Carrier / operator, journey, origin, destination, departure, seat, boarding group | Board a specified journey |
| Reservation | Resource, location, reservation window, party / capacity reference | Claim a reserved resource |
| Claim stub | Item / order reference, collection location, claim window | Claim or retrieve an item |
| Access pass | Facility, zone, access window, allowed uses | Access a controlled area |

Profiles should specialize the typed API and validation rules without creating unrelated file formats or weakening common ticket requirements. A profile-specific class may extend or compose the root MajikTicket model, but every profile uses the same versioned document and proof framework unless a future protocol generation explicitly changes that rule.

### 3.6 Validity and usage policy

The ticket's business validity and permitted use count are different:
- validFrom is optional and prevents redemption before a defined time.
- expiresAt is mandatory and defines the last valid instant for redemption.
- usage.mode = single allows one successful redemption.
- usage.mode = limited allows a fixed positive maximum count.
- usage.mode = unlimited allows repeated redemptions until expiry, subject to profile and event policy.

A relative authoring option such as validForSeconds must be converted into an absolute UTC expiresAt before the ticket is signed. There is no perpetual or never-expiring finalized ticket in the V1 proposal.

The signed ticket remains immutable after redemption. Redemption count, scanner ID, receipt ID, and local spent-state are maintained by a separate durable ledger. A copy of a ticket is still a copy of the same ticket ID; the ledger must detect repeated use within its coordination scope.

### 3.7 Redemption and offline state

A ticket can be cryptographically authentic and unexpired while already consumed. Therefore verification and redemption must be separate:

- Verification checks format, trust, signatures, signer policy, time, holder rules, event context, and authenticated status inputs.
- Redemption atomically checks local usage state, records the successful use, and emits a redemption receipt.

The ledger is a persistence port, not part of the signed ticket file. A local embedded database or application-provided store may implement it. A successful redemption should be recorded atomically against the ticket ID before access is granted.

Independent scanners with no shared storage or communication cannot enforce a global one-time or global N-use limit. Offline deployments must select a coordination model: one scanner, a shared local network / store, pre-allocated redemption quotas, or later synchronization with explicit conflict handling. A cloud-backed service can be an optional coordination adapter.

## 4. Proposed public API

The following names describe responsibilities, not frozen TypeScript signatures. Exact types, generics, method options, and error codes are Phase 1 decisions.

| API | Responsibility |
|---|---|
| MajikTicketDraft | Validated unsigned ticket-issuance input. It grants no rights and cannot be redeemed. |
| MajikTicket | Immutable parsed or finalized ticket value. Parsing does not establish trust or redemption eligibility. |
| MajikTicketFactory | Shared draft construction and JSON / CBOR / .mjktix parsing boundary. |
| MajikTicketIssuer | Coordinates mandatory event-owner and issuer signatures, policy-required staff signatures, and optional holder acceptance. |
| MajikTicketVerifier | Performs stateless cryptographic and policy verification against external trust and context. |
| MajikTicketRedeemer | Adds durable, atomic usage-count and replay-state enforcement through a storage port. |
| TicketProfileRegistry | Resolves profile-specific validators and typed projections without changing the root protocol. |
| EventAuthorityProvider | Supplies event identity, authorized signer roster / policy, public trust context, and signing operations through narrow interfaces. |
| MajikTicketError | Typed errors with stable categories and codes. |

The planned MajikEvent package should be the higher-level orchestrator:
1. Create or load an event-scoped key through Majik Key.
2. Maintain the event's trusted identity, public manifest, roster, and signing policy.
3. Build an event-authority context for MajikTicket.
4. Coordinate ticket drafts, issuer and staff signatures, holder acceptance, finalization, and distribution.
5. Configure local verifiers and redemption-ledger implementations.

MajikTicket must not import the planned MajikEvent package. The dependency direction is MajikEvent → MajikTicket → narrow provider interfaces; MajikEvent may compose MajikKey and MajikTicket. This avoids a package cycle and lets other applications use the ticket SDK with compatible adapters.

## 5. Signing, algorithms, and finalization

Every finalized ticket requires:
1. A mandatory event-owner signature over the canonical ticket payload.
2. A mandatory issuer signature over the canonical ticket payload.
3. Every additional staff signature required by the authenticated signer policy.
4. A holder acceptance signature only when the signed recipient policy requires it.
5. A Majik Signature envelope seal after all required signatures are collected.
6. A separate event-owner-signed finalization attestation over the exact sealed envelope and ticket context.

The event policy chooses the exact supported algorithm set. The initial proposal uses one exact event-selected set for every required signer, avoiding ambiguity between signers. Every required signer must complete every algorithm in that set. Unsupported or partially satisfied sets fail closed. The exact Majik Signature V2 envelope contract, signer ordering, and algorithm identifiers must be verified against the SDK version targeted by implementation.

The ticket's validity.expiresAt is the authoritative business-expiration rule. Majik Signature's per-signature validUntil is a separate cryptographic-validity bound. The proposed invariant is that every required signature remains cryptographically valid at least through the ticket's business expiry; a longer signature-validity period may be used for audit verification, but it never extends the ticket's redemption window. This mapping must be confirmed against Majik Signature's actual verification semantics before the wire format is frozen.

A seal is an integrity commitment, not a digital signature, not key authorization, and not physical write protection. The separate event-owner finalization attestation binds the exact sealed envelope so that replacing the envelope and recomputing its seal is detectable.

## 6. Protocol and file-format baseline

- Format identifier: MJKTIX.
- Extension: .mjktix.
- Proposed current protocol generation: MJKTIX V1.
- Proposed payload schema: version 1.
- Proposed container version: 1.
- Normative binary encoding: one RFC 8949 core-deterministic CBOR data item.
- JSON: secondary authoring / inspection representation only.
- No ZIP, archive wrapper, or JSON prefix is required for the V1 binary document.
- Protocol version, payload schema version, container version, ticket-profile version, and Majik Signature envelope version are separate fields.
- Version dispatch is explicit. Unknown versions, unsupported critical fields, and malformed encodings fail closed.
- V1 never retries an older parser, weaker algorithm set, or alternate interpretation.

The detailed proposal is in MJKTIX_SPEC.md. The format proposal is not stable until its schema, canonicalization rules, encoder / decoder behavior, and test vectors are reviewed and implemented.

## 7. CLI direction

The Commander-based CLI is named mjktix. It must use the same factories, issuer, verifier, and redeemer as the TypeScript API; no independent signing or verification logic is permitted.

Planned command families include:
- draft and validate for preparing and validating unsigned ticket input.
- issue, cosign, and finalize for the multi-party issuance lifecycle.
- inspect for explicitly untrusted document inspection.
- verify for cryptographic / policy verification using an independently provisioned event trust bundle.
- redeem for stateful local consumption using a durable ledger.
- ledger for local usage-state inspection and export.
- event trust for importing / inspecting event verification material, subject to later trust-bundle design.

CLI key options identify local Majik Key handles or provider references. They must never accept raw private-key bytes, seeds, mnemonics, passphrases, or recovery phrases as command-line arguments.

## 8. Quality and security baseline

- Vitest is the required unit-test framework.
- Domain validation and protocol handling must be independently testable through injected providers.
- Deterministic-CBOR conformance, malformed-input, duplicate-key, size, depth, and unknown-version tests are required.
- Multi-signer policy, role substitution, algorithm downgrade, partial hybrid signatures, recipient acceptance, and finalization tests are required.
- Expiry, time-boundary, redemption-count, duplicate presentation, local concurrency, ledger corruption, and offline synchronization tests are required.
- Parser / verifier / redeemer behavior must be bounded and return typed errors.
- No network calls are made by the core parser, verifier, or local redeemer.
- Examples and tests must use synthetic identities and public keys only.
- CI, release automation, and supply-chain controls are designed in a later phase; this Phase 0 PR does not introduce workflows.

## 9. Scope boundaries

The V1 protocol does not promise anti-screenshot or anti-copy protection for bearer tickets, globally consistent redemption across isolated devices, trusted wall-clock time, identity proof, payment processing, or real-time revocation without a delivered status update. It does not claim conformance with airline, rail, maritime, government, or other regulated boarding / credential standards unless a separate integration proves that conformance.

## 10. Phase 0 exit criteria

Phase 0 is ready for review when the repository records:
- A clear use-case scope and consistent terminology.
- The mandatory event-owner and issuer signature model.
- The team signer and recipient-acceptance policies.
- The use-limit, expiry, and offline-redemption boundaries.
- The CBOR-first file-format and versioning proposal.
- The planned MajikEvent / MajikKey / MajikTicket dependency direction.
- The architecture, lifecycle, threat model, API surface, and CLI direction.
- The open decisions that must be resolved before protocol and API freeze.
- A contributor guide, PR template, roadmap, and development checklist.
