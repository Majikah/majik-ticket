# MajikTicket Master Plan

**Status:** Phases 0–6 delivered. Phase 5 durable offline redemption was merged in PR #25 and Phase 6 authority trust lifecycle was merged in PR #26 on 2026-12-23. Phase 7 CLI and adversarial hardening is in progress; Batch 1 adds explicit event-owner, event-ID, payload-substitution, expiry, and holder-presentation coverage. Concrete LAN/cloud transports, protected key backup, and retention enforcement remain host integrations.
**Canonical extension:** .mjktix  
**Proposed package:** @majikah/majik-ticket  
**Proposed CLI:** mjktix

## 1. Vision

Build a reusable, offline-first TypeScript / JavaScript ticket protocol and SDK for issuing, distributing, verifying, presenting, and redeeming portable cryptographically authenticated tickets.

MajikTicket should support event admission without being limited to events. The same core should represent a right to enter a venue, claim a queue position, board a journey, access a reservation, collect an item, or consume a defined service. A ticket is a signed, bounded authorization instrument. Its profile determines the meaning of its claims; its core protocol determines identity, validity, usage, signature, and verification semantics.

The cryptographic foundation is Majik Key plus Majik Signature. A planned MajikEvent SDK will compose Majik Key and MajikTicket to provide event-scoped identity, team management, issuer workflows, and event-level orchestration. Majikah maintains the SDK but must not be assumed to be the issuer or a universal authority for tickets.

## 2. Product principles

- **Offline-first:** creating, parsing, verifying, and locally redeeming tickets must not require a Majikah cloud service.
- **Authority-root authenticated:** every finalized ticket requires the designated ticket authority to sign the ticket payload. For EventTicket, MajikEvent's dedicated event-owner key fulfills this mandatory role. This is a non-optional protocol invariant.
- **Issuer authenticated:** every finalized ticket also requires a distinct ticket-issuer signature. The authority proof and issuer proof represent different responsibilities and cannot silently substitute for one another.
- **Policy-governed team signing:** a ticket authority may require selected staff members, all members of a designated signer group, or a threshold of eligible staff. The ticket contains an authenticated policy snapshot or reference sufficient for deterministic verification.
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

### 3.1 Ticket authority

The ticket authority is the organization or scoped entity that controls the entitlement represented by a ticket. Every finalized ticket requires a signature in the generic `authority` role. The authority is independent from the actor who issues an individual ticket.

For an `EventTicket`, the planned MajikEvent SDK creates or loads a dedicated event-scoped key through Majik Key; that event-owner key fulfills the ticket-authority role. For other profiles, the authority may be a queue operator, carrier, reservation provider, service operator, or another responsible authority. MajikTicket must not assume every ticket belongs to an event.

The authority:
1. Signs every ticket's canonical payload in the mandatory authority role.
2. Authorizes issuer / staff identities, roles, scopes, algorithm policy, and applicable validity periods.
3. Publishes authenticated authority context and status updates where the profile requires mutable external context, such as an event schedule revision.

The authority public key must be provisioned to verifiers independently. A ticket cannot establish trust in its own authority key merely by embedding that key.

Authority-key rotation, recovery, and delegation must preserve an auditable chain from the previously trusted authority identity. Event-specific key and schedule lifecycle orchestration belongs to MajikEvent, which implements the generic provider ports defined by MajikTicket. Exact manifest and key-transition formats remain phase-gated.

### 3.2 Issuer

The issuer is the authenticated actor that authorizes a particular ticket issuance. It may be an organizer, staff member, service account, box-office operator, or authorized integration. The issuer signs in the issuer role and must be distinct from the authority signer key in the initial security baseline.

The issuer's public key and role must be authorized by the ticket authority. The verifier must not trust a self-declared issuer key from the ticket. A ticket may carry the public signer descriptor as a hint, but its authorization must trace back to the independently trusted authority key and authenticated roster / manifest.

### 3.3 Staff co-signers

Staff co-signers are additional authority-authorized actors who approve a ticket issuance. Proposed policy modes include:
- **Authority and issuer only:** no additional staff co-signature.
- **Explicit signers:** every signer ID in a configured required set must sign.
- **All in group:** every active signer in a named, versioned group must sign.
- **Threshold:** at least a defined number of distinct eligible members in a group must sign.

A signature counts for one signer identity and one declared purpose. Duplicate signatures, aliases, or one key used to satisfy multiple distinct signer identities must not inflate a threshold. A staff signature does not replace the authority or issuer signature.

The authority signer roster must bind stable signer IDs, public-key descriptors, roles, algorithm capabilities, authorization scope, and applicable validity periods. Its authority must ultimately derive from the authority trust anchor.

### 3.4 Holder and recipient acceptance

A ticket can be a bearer ticket or a holder-bound ticket.

- **Bearer:** possession of the ticket is sufficient for the holder dimension; no holder key or acceptance signature is required by default.
- **Bound:** the payload identifies an opaque holder reference and, where required, a public-key binding.
- **Acceptance required:** the holder signs a purpose-specific acceptance statement over the exact ticket digest. If acceptance is required before finalization, the holder's eligible key must be enrolled or bound before the signing policy is frozen.

Holder acceptance confirms acceptance of the exact ticket; it does not prove legal identity, prevent copying, or grant rights not present in the issuer-signed payload. Proof of possession and real-world identity verification are separate concerns.

### 3.5 Ticket and ticket profiles

The root domain object is MajikTicket. It represents a portable signed ticket with:
- Stable ticket ID and protocol / schema version.
- Ticket-authority identity and authority-policy context.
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
- usage.mode = unlimited allows repeated redemptions until expiry, subject to profile and authority policy.

A relative authoring option such as validForSeconds must be converted into an absolute UTC expiresAt before the ticket is signed. There is no perpetual or never-expiring finalized ticket in the V1 proposal.

The signed ticket remains immutable after redemption. Redemption count, scanner ID, receipt ID, and local spent-state are maintained by a separate durable ledger. A copy of a ticket is still a copy of the same ticket ID; the ledger must detect repeated use within its coordination scope.

### 3.7 Redemption and offline state

A ticket can be cryptographically authentic and unexpired while already consumed. Therefore verification and redemption must be separate:

- Verification checks format, trust, signatures, signer policy, time, holder rules, event context, and authenticated status inputs.
- Redemption atomically checks local usage state, records the successful use, and emits a redemption receipt.

The ledger is a persistence port, not part of the signed ticket file. The reference Node.js `FileRedemptionStore` stores canonical ledger records and signed receipts in a local file, uses a same-host exclusive lock and atomic replacement writes, and hashes the append-only record chain with SHA3-512. Other runtimes can provide a transactional `RedemptionStore`. The receipt is signed by an injected local operator signer and is persisted in the same ledger replacement before success is returned.

Independent scanners with no shared storage or communication cannot enforce a global one-time or global N-use limit. The reference file adapter coordinates cooperating processes on the same host and local filesystem only; it is not a distributed lock and must not be deployed over arbitrary network shares. Offline deployments must select a coordination model: one host-local ledger, a correctly coordinated transactional backend, Phase 6 pre-allocated quotas, or later synchronization with explicit conflict handling. A cloud-backed service remains optional.

### 3.8 Authority context, rescheduling, and amendments

Authority state and ticket state are separate. A finalized ticket is an immutable snapshot of the entitlement and policy at issuance. An authority may later publish signed context updates without rewriting tickets.

For an event ticket, MajikEvent retains the same permanent `eventId` when the same underlying event is postponed or rescheduled. It appends an authority-signed schedule amendment with a monotonically increasing revision, the previous revision and digest, issue/effective timestamps, and replacement schedule fields. The update chain is append-only. A verifier applies the latest authenticated event context while preserving original ticket bytes and signatures. The event-entry profile records the event identity and schedule revision known at issuance so the verifier can establish update lineage.

MajikTicket exposes only generic authority-context interfaces; it does not define or import a MajikEvent class or event-schedule model. MajikEvent owns event-specific schedule amendments and implements the provider/resolver ports. Offline verifiers must report whether their event context is current, stale, missing, incomplete, or invalid; a signed but old schedule is not proof that no later postponement exists.

An event update cannot override a ticket's signed `validity.expiresAt`. Set event-ticket expiry to the intended admission cutoff (including an operational grace period), not automatically to the original event start. If a reschedule moves beyond that expiry, the conservative V1 path is a replacement ticket with a new ticket ID and a signed supersession relationship. A future ticket-scoped amendment record may support narrowly allow-listed expiry extensions, but it must be a separate signed append-only document referencing the original ticket digest and prior amendment digest. It must never append or replace signatures in the original `.mjktix` file.

Cancellation is a distinct signed authority-status update, not a reschedule. It must not erase event or ticket history.
### 3.9 Identity, identifiers, and digest conventions

The event-entry profile's `eventId` is a UUIDv4 generated when the event is created. It is independent of authority keys and remains stable across rescheduling and operational-key rotation. A generic `authorityId` identifies the organizer / authority principal and may be shared by multiple events. Authenticated authority context establishes the association between the event ID and its responsible authority.

Every `ticketId` is a UUIDv4 generated with a CSPRNG before signing and embedded in the canonical payload. It is not derived from the payload, signature, or signature envelope. JSON uses canonical lowercase UUID text; CBOR uses the UUID's 16 bytes as a byte string.

Digest-valued fields—including key fingerprints, roster / policy digests, canonical payload and sealed-envelope digests, update-chain links, and external document digests—reuse Majik Signature's public `MajikHash` value object. Every digest carries an explicit algorithm identifier and uses a domain-separated canonical input. The V1 digest profile selects `hash:sha3-512` explicitly, subject to confirmation against the targeted Majik Signature registry; no implicit default or fallback is permitted. The existing `MajikKey.fingerprint` remains its current SHA-256/X25519 account fingerprint and is not relabeled as `MajikHash`.

See [Identity, identifiers, and crypto-agile hashing](docs/IDENTITY_AND_HASHING.md) for the full rules and test gates.

## 4. Proposed public API

The following names describe responsibilities, not frozen TypeScript signatures. Exact types, generics, method options, and error codes are Phase 1 decisions.

| API | Responsibility |
|---|---|
| MajikTicketDraft | Validated unsigned ticket-issuance input. It grants no rights and cannot be redeemed. |
| MajikTicket | Immutable parsed or finalized ticket value. Parsing does not establish trust or redemption eligibility. |
| MajikTicketFactory | Shared draft construction and JSON / CBOR / .mjktix parsing boundary. |
| MajikTicketIssuer | Coordinates mandatory authority and issuer signatures, policy-required staff signatures, and optional holder acceptance. |
| MajikTicketVerifier | Performs stateless cryptographic and policy verification against external trust and context. |
| MajikTicketRedeemer | Adds durable, atomic usage-count and replay-state enforcement through a storage port. |
| TicketProfileRegistry | Resolves profile-specific validators and typed projections without changing the root protocol. |
| TicketAuthorityProvider | Supplies generic authority identity, authorized signer roster / policy, public trust context, and signing operations through a narrow interface. |
| MajikTicketError | Typed errors with stable categories and codes. |

The planned MajikEvent package should be the higher-level event orchestrator and a concrete implementation of MajikTicket's generic authority ports:
1. Create or load an event-scoped key through Majik Key.
2. Maintain the event's trusted identity, public manifest, roster, and signing policy.
3. Build a ticket-authority context for MajikTicket.
4. Coordinate ticket drafts, issuer and staff signatures, holder acceptance, finalization, and distribution.
5. Configure local verifiers and redemption-ledger implementations.

MajikTicket must not import the planned MajikEvent package, even with `import type`. The dependency direction is MajikEvent → MajikTicket → generic provider interfaces defined by MajikTicket; MajikEvent may compose MajikKey and MajikTicket. This avoids a package cycle and lets queue, transport, reservation, and other applications use compatible authority adapters.

## 5. Signing, algorithms, and finalization

Every finalized ticket requires:
1. A mandatory authority signature over the canonical ticket payload.
2. A mandatory issuer signature over the canonical ticket payload.
3. Every additional staff signature required by the authenticated signer policy.
4. A holder acceptance signature only when the signed recipient policy requires it.
5. A Majik Signature envelope seal after all required signatures are collected.
6. A separate authority-signed finalization attestation over the exact sealed envelope and ticket context.

The authority policy chooses the exact supported algorithm set. The initial proposal uses one exact authority-selected set for every required signer, avoiding ambiguity between signers. Every required signer must complete every algorithm in that set. Unsupported or partially satisfied sets fail closed. The implementation uses Majik Signature V2's public APIs for envelope policy, record signing, seal verification, and signature verification. The V1 verifier enforces the same exact algorithm set and signer roles used during issuance.

The ticket's validity.expiresAt is the authoritative business-expiration rule. Majik Signature's per-signature validUntil is a separate cryptographic-validity bound. The implemented V1 invariant is stricter: every required signer record and finalization attestation has validUntil exactly equal to the ticket's expiresAt. Consumer verification evaluates cryptographic record validity at the ticket boundary separately from the business expiry result; a valid signature never extends the ticket's redemption window.

A seal is an integrity commitment, not a digital signature, not key authorization, and not physical write protection. The separate authority finalization attestation binds the exact sealed envelope so that replacing the envelope and recomputing its seal is detectable.

## 5.1 Consumer verification and eligibility (Phase 4)

The consumer verifier is a separate stateless service. It rebuilds the canonical V1 payload and digest, resolves authority and signer descriptors from independent trust configuration, verifies all required Majik Signature V2 records, checks exact signer roles / purposes / algorithm sets, validates the envelope seal and authority finalization attestation, and evaluates signed time, current status, authority context, holder binding, and caller / profile eligibility.

The verifier performs no network I/O. Hosts supply local resolver adapters for authority trust, authenticated rosters, ticket status / revocation, holder identity, authority context, and application-specific eligibility. Missing or stale evidence is indeterminate, never an implicit pass. A successful verification is not a redemption receipt and does not establish that a single-use or limited-use ticket remains unused.

The Phase 4 verifier is delivered, and Phase 6 now supplies root-pinned manifests, key transitions, issuer delegation, signed status/context chains, and transport-neutral receipt reconciliation/synchronization (merged PR #26). Hosts still provision roots and checkpoints out of band and supply authenticated event, status, holder, and clock context. Durable atomic redemption remains the separate Phase 5 service.

### 3.7.1 Phase 5 signed redemption evidence and storage

Each successful redemption commits a separate V1 receipt that binds the authority, ticket ID, canonical ticket payload digest, redemption ID, verifier ID, store-allocated ordinal, redemption timestamp, usage policy, signed validity snapshot, and receipt signer identity / algorithm set. The receipt transcript is domain-separated and signed with Majik Signature V2 under the dedicated `ticket-redemption-receipt` purpose. Receipt import verifies both the receipt signer and the originating ticket binding. It is not an authority countersignature and does not claim the scanner operated correctly.

The reference ledger hash chain detects record alteration, truncation, and inconsistent ordinals. It cannot detect restoration of an older internally valid snapshot without an independently retained checkpoint. Checkpointed restore is explicit; corrupt existing files must be quarantined before restore. The adapter's guarantee is local and host-scoped, not global.

## 5.2 Authority trust lifecycle and synchronization (Phase 6)

The V1 authority-control layer is append-only and independent of the ticket file:

- `AuthorityManifestPayload` binds the authority, active signer and X25519 identity, roster snapshot, issuer delegations, metadata origins, and freshness/retention policy.
- `AuthorityTrustAnchor` is provisioned independently. A trust bundle contains signed manifests, status snapshots, and profile-context updates, but never contains the root pin that authenticates itself.
- Manifest revisions are contiguous and predecessor-linked. Rotation requires proof of possession from the new authority key and a scheduled effective time; historical tickets resolve the exact roster revision they pinned.
- Issuer proofs require the `ticket.issue` scope in the signed delegation associated with the exact roster revision at ticket issuance time.
- Status snapshots preserve revocations cumulatively. Context updates are separate, profile-specific, revision-linked records and cannot change a ticket's signed expiry.
- `AuthorityTrustService` supplies the trust, roster, status, and context resolver contracts. `MajikKeyAuthorityRecordCrypto` signs authority records; `MajikSignatureAuthorityRecordVerifier` verifies them using public trust descriptors without an authority private key.
- Receipt reconciliation deduplicates byte-identical receipts and reports all detected history conflicts. `RedemptionSyncService` coordinates an injected `RedemptionSyncTransport`; this package does not provide an HTTP/cloud service or promise global single-use across disconnected stores.

Private-key generation and backup remain with Majik Key or a host-provided protected provider. A compromised root requires an out-of-band replacement trust anchor and checkpoint; it cannot be recovered by an untrusted manifest. Concrete transport authentication, network egress controls, audit persistence, and retention enforcement are host/deployment responsibilities.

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
- verify for cryptographic / policy verification using an independently provisioned authority trust bundle.
- redeem for stateful local consumption using a durable ledger.
- ledger for local usage-state inspection and export.
- authority trust for importing / inspecting event verification material, subject to later trust-bundle design.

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

Phase 0 exit criteria were satisfied on 2026-12-22. The baseline was accepted through the maintainer's merge of PRs #1–#3. This is approval of the design direction for Phase 1, not a claim that MJKTIX V1, its wire format, or any runtime behavior is frozen or implemented.

The Phase 0 baseline records:
- A clear use-case scope and consistent terminology.
- The mandatory authority and issuer signature model.
- The team signer and recipient-acceptance policies.
- The use-limit, expiry, and offline-redemption boundaries.
- The CBOR-first file-format and versioning proposal.
- The planned MajikEvent / MajikKey / MajikTicket dependency direction.
- The architecture, lifecycle, threat model, API surface, and CLI direction.
- The open decisions that must be resolved before protocol and API freeze.
- A contributor guide, PR template, roadmap, and development checklist.


## Phase 1 execution plan

The approved next step is [Phase 1 — Domain Model and API Contracts](docs/PHASE_1_PLAN.md). Phase 1 establishes typed domain contracts, provider ports, error and result models, protocol dispatch, the CLI shell, and tests. It does not implement deterministic CBOR, cryptographic issuance or verification, or durable redemption storage.


## 5.3 Event and holder presentation boundaries (Phase 7)

The `event-entry` profile signs its `eventId` into the canonical ticket payload. A scanner must compare that signed value with an event ID obtained from its own authenticated configuration through `TicketEligibilityEvaluator`; a ticket cannot tell the scanner which event it is currently attending. A scanner that does not trust the ticket's authority must reject it as untrusted.

A holder-bound ticket can reject a different authenticated presenter key. Deployments that require device binding may provision the device key as the holder key. This does not protect against theft or cloning of that private key. Bearer tickets are copyable: two disconnected scanners with the same current authority trust and event context can independently verify the same copied bytes. Single-use enforcement requires a shared/appropriately coordinated redemption store or later receipt synchronization; disconnected devices cannot guarantee global uniqueness.

The canonical payload digest, signer transcripts, envelope seal, and authority finalization attestation bind the ticket claims and proof bundle. Replacing claims, ticket ID, expiry, or proof material with values from another ticket must fail structural or cryptographic verification. V1 expiry is immutable; a later event schedule does not extend the original signed `expiresAt`.
