# Phase 0 — Repository and Design Decisions

**Status:** Approved Phase 0 design baseline (2026-12-22). The decisions establish the accepted direction for the API and protocol phases; they do not claim that MJKTIX V1, its wire format, or the TypeScript API is stable.

This document consolidates the intended behavior across the README, Master Plan, MJKTIX specification, architecture, lifecycle, threat model, API surface, and CLI direction.

## 1. Product scope

MajikTicket is a provider-neutral ticket SDK and portable ticket-document protocol. It supports event admission and other ticket-shaped actions such as queue access, boarding, reservations, access passes, and claim stubs. Majikah maintains the SDK but is not the implicit ticket authority, issuer, trust authority, or ticket marketplace.

The canonical file extension is **.mjktix**. The proposed media type is application/vnd.majikah.mjktix; no registration status is asserted.

## 2. Trust roles are separate

The initial baseline distinguishes:

1. **Ticket authority:** the generic authority responsible for the entitlement. Its authority-role signature is mandatory on every finalized ticket. For EventTicket, the dedicated MajikEvent event-owner key fulfills this role.
2. **Issuer:** the actor authorizing the particular ticket issuance. A separate issuer signature is mandatory.
3. **Staff co-signers:** additional authority-authorized signers required by the authority's explicit, all-of, or threshold policy.
4. **Holder:** the party presenting the ticket. Holder acceptance is optional by default and can be required by policy.

A staff signature never replaces the authority signature. An issuer signature never silently replaces the authority signature. Duplicate signature records or one key reused under multiple signer identifiers cannot inflate a threshold.

## 3. MajikEvent and MajikKey composition

The planned MajikEvent SDK creates or loads a dedicated event-scoped authority key through Majik Key. The event's UUIDv4 `eventId` is generated independently and is not derived from that key. A key handle / provider is used for signing; private material remains within Majik Key's key-management boundary and is never included in ticket files or routine public objects.

MajikEvent orchestrates MajikTicket through the generic TicketAuthorityProvider and AuthorityContextResolver interfaces. MajikTicket must not import MajikEvent, including type-only imports, preventing a circular dependency. A compatible application may provide the authority interface without using the MajikEvent SDK.

The authority key is independently provisioned to offline verifiers. Event key rotation and recovery must retain an authenticated transition from previously trusted event identity material.

## Identity, identifiers, and digest model

The design distinguishes the event occurrence, authority principal, individual authority key, ticket instance, and content digests:

- An EventTicket's `eventId` is a UUIDv4 generated when the event is created. It is independent of the authority's signing keys and remains stable across rescheduling and operational-key rotation.
- `authorityId` identifies the generic organizer / authority principal and is separate from `eventId`; one authority may own many events.
- `authorityKeyId` identifies a particular key entry in the authority manifest. `authorityKeyFingerprint` identifies that exact public-key descriptor using `MajikHash`.
- `ticketId` is a UUIDv4 generated with a CSPRNG when the draft is created, before signing. It is not derived from the signature, signature envelope, ticket payload, or timestamp.
- Digest-bearing fields reuse Majik Signature's public `MajikHash` format with explicit algorithm identifiers and purpose-specific domain separation. No new hash registry is defined in MajikTicket.

Compatibility note: the currently documented `MajikKey.fingerprint` is a Base64 SHA-256 digest of an X25519 public key and is not a `MajikHash`. MajikTicket must not silently relabel or reinterpret it. UUID identifiers are independent of this fingerprint. The initial digest profile selects `hash:sha3-512` explicitly for digest-valued fields, subject to verification against the target Majik Signature public registry. Hash fingerprints are collision-resistant, not mathematically unique, and do not make a classical key post-quantum.

The detailed rules and required vectors are in [Identity, identifiers, and crypto-agile hashing](IDENTITY_AND_HASHING.md).

## 4. Signer policy

The authority policy selects the exact required algorithm set and the required signer identities / roles. The initial V1 proposal uses the same exact algorithm set for every required ticket signer; every required signer must satisfy every component. The issuer cannot silently reduce the event's algorithm requirements on an individual ticket.

The base required roles are ticket authority and issuer. Additional staff signers may be selected explicitly, by group all-of, or by group threshold. Signer descriptors and authorization must be authenticated by the authority trust root, typically through a signed authority manifest or roster snapshot.

## 5. Recipient acceptance

Recipient acceptance is not mandatory for ordinary bearer tickets. A ticket may instead be holder-bound. A strict policy may require an acceptance signature over the exact canonical ticket digest.

When acceptance is required before finalization, an eligible recipient key must be enrolled or bound before the signer allowlist and proof policy are frozen. Acceptance, proof of possession, and real-world identity verification remain separate claims.

## 6. Ticket validity and usage

Every finalized ticket MUST have an absolute expiresAt. Optional validFrom prevents early use. A relative duration is normalized to an absolute UTC expiry before signing.

The proposed usage modes are single redemption, a fixed maximum count, or repeated redemption until expiry. The ticket's signed usage policy is immutable. A separate durable redemption ledger tracks consumed uses; a ticket file is never rewritten to decrement a counter.

A ticket with valid signatures can still be expired, revoked, not yet valid, or already consumed. Verification and stateful redemption are distinct operations.

## 7. Offline-first boundary

Parsing, cryptographic verification, and locally coordinated redemption must work without a cloud service. A durable local ledger can enforce limits within its coordination scope.

Two disconnected scanners with no shared state cannot guarantee a globally enforced one-time or N-use limit. Deployments must choose shared local state, one designated scanner, pre-allocated quotas, or a synchronization / online model. This limitation must be stated in API results and deployment documentation rather than hidden.

## 8. Cryptographic integration and finalization

Majik Key manages key identity and private-key operations. Majik Signature provides signature, verification, multi-algorithm envelope, seal, and signature-expiration operations. MajikTicket must use narrow adapters and not reimplement cryptographic primitives.

Every finalized ticket requires:
- Mandatory ticket-authority signature (fulfilled by the event-owner key for EventTicket).
- Issuer signature.
- All additional signatures required by the authenticated policy.
- Holder acceptance when required.
- Majik Signature envelope seal after all required signatures.
- A separate authority-signed finalization attestation over the exact sealed envelope.

The seal is not a signature or physical write protection. The attestation binds the sealed envelope to the event, ticket, policy, and version context.

Business expiry and Majik Signature validUntil are distinct. The ticket's expiresAt always controls redemption eligibility. The proposed rule requires each signature to remain cryptographically valid at least through business expiry; a longer signature-validity period may support post-expiry audit verification. The exact mapping must be validated against Majik Signature before V1 freeze.

## 9. Serialization and versioning

MJKTIX V1 is proposed as one RFC 8949 core-deterministic CBOR data item. JSON is a secondary authoring / inspection representation. No ZIP wrapper or ambiguous binary fallback is planned.

The following versions are independent:
- MJKTIX protocol version.
- Ticket payload schema version.
- Container version.
- Ticket profile version.
- Majik Signature envelope / protocol version.

Every parser uses strict version dispatch. Unknown versions, unknown critical fields, unsupported algorithm requirements, and malformed CBOR fail closed. A future version receives an isolated handler; the parser must not retry with weaker semantics.

## 10. Architecture direction

The intended dependency direction is:

~~~text
MajikEvent → MajikTicket → generic authority / signer-provider interfaces
~~~

MajikEvent may compose MajikKey and MajikTicket. MajikTicket depends on Majik Key and Majik Signature through adapters, and on an injected storage interface for local redemption. The core does not require a cloud API, database vendor, or network transport.

## 11. Authority-context updates and event rescheduling

A reschedule of the same event does not create a new MajikEvent. The event keeps its permanent `eventId` and authority identity. MajikEvent publishes a separately signed, append-only schedule amendment with a monotonic revision, predecessor revision and digest, issued/effective timestamps, and replacement schedule fields. The authority signature is mandatory; additional approvals follow the authenticated event signer policy.

Existing EventTickets remain bound to the same event ID and the schedule revision known at issuance. The MajikTicket verifier receives a current, authenticated authority-context result through an injected resolver. A verified update changes the event context used for eligibility and display; it does not alter ticket claims, signature envelope, seal, finalization attestation, ticket ID, or redemption history. Offline clients must report the freshness of their event schedule revision.

The event update MUST NOT override the ticket's mandatory signed `expiresAt`. Organizers should set expiry to a defined last-admission cutoff, including a reasonable grace period, rather than simply the original event start. When a new date exceeds a ticket's expiry, the V1 baseline requires a replacement ticket with a new ID and a signed supersession relationship. A future ticket-level amendment record may allow specific, narrowly defined changes such as expiry extension, but must be a separate signed document linked to the exact ticket digest and a monotonic amendment chain. It must never be appended to or replace signatures inside the original .mjktix file.

MajikTicket owns the generic authority-context resolver and ticket-amendment boundaries. MajikEvent owns the event schedule schema, organizer operation, and event-specific update records. A cancellation is a separate signed authority-status update.
## 12. Decisions deferred to later phases

| Decision | Owner phase | Reason / required evidence |
|---|---|---|
| Exact TypeScript signatures, generics, and error codes | Phase 1 | Requires complete domain and test-contract review. |
| Whether API subclasses or profile composition are primary | Phase 1 | Must balance ergonomics with schema evolution. |
| Generic authority-manifest / signer-roster wire format | Phase 1–2 | Must support offline trust, rotation, and role authorization across event and non-event profiles. |
| Event schedule amendment format and revision-chain semantics | Phase 1–2 | Must support stable event identity, rescheduling, signed schedule history, and offline freshness. |
| Ticket-scoped amendment format / allowed fields | Phase 1–2 | Must decide whether a later version supports signed expiry extensions or uses replacement tickets; depends on archival signature-expiry semantics. |
| Exact envelope signer representation and purpose mapping | Phase 1–3 | Must be verified against Majik Signature V2 APIs. |
| Exact algorithm registry identifiers and support matrix | Phase 1–3 | Must match the SDK registry rather than hard-coded assumptions. |
| Signature validUntil mapping and archival verification behavior | Phase 1–3 | Must match actual Majik Signature verification semantics. |
| Final CBOR field mapping and canonicalization | Phase 2 | Requires encoder / decoder and conformance vectors. |
| Hard parser limits and maximum ticket size | Phase 2 | Must be justified by profile needs and resource bounds. |
| Precise threshold and group roster snapshot semantics | Phase 1–3 | Must prevent role ambiguity, duplicate identities, and roster races. |
| Holder acceptance timing and holder-key enrollment | Phase 1–3 | Depends on bearer / bound-holder product workflows. |
| Local redemption-store transaction contract | Phase 1–5 | Must establish atomicity and crash behavior. |
| Global offline quota / multi-scanner conflict policy | Phase 5–6 | Requires a defined coordination deployment model. |
| Revocation freshness and signed status distribution | Phase 4–6 | Depends on offline event lifecycle and sync model. |
| Event key recovery and rotation chain | Phase 1–6 | Requires trust-root and operational key management design. |
| CLI exact options, command semantics, and exit codes | Phase 1–7 | Commands are scaffolded before operations are implemented. |
| Media-type registration | Release planning | Registration is separate from proposing a type string. |

## 13. Phase 0 acceptance criteria

Phase 0 is accepted when the repository's scope, trust roles, offline boundary, lifecycle, security model, CBOR-first file proposal, architecture, API surface, CLI direction, contributor workflow, roadmap, and open decisions have been reviewed together. This is a documentation baseline only; it does not imply runtime or wire-format conformance.


## 14. Phase 0 closeout record

**Acceptance date:** 2026-12-22.  
**Acceptance basis:** maintainer acceptance through the merge of the three Phase 0 design pull requests:

- [PR #1 — establish the Phase 0 foundation](https://github.com/Majikah/majik-ticket/pull/1).
- [PR #2 — define the generic authority model and signed event-context amendments](https://github.com/Majikah/majik-ticket/pull/2).
- [PR #3 — define UUIDv4 identifiers and MajikHash conventions](https://github.com/Majikah/majik-ticket/pull/3).

The accepted baseline covers product scope and terminology; mandatory, distinct authority and issuer roles; signer and holder-policy direction; expiry and offline-redemption boundaries; the MajikEvent → MajikTicket dependency direction; immutable ticket and append-only authority-update boundaries; UUIDv4 identity semantics; MajikHash reuse; the proposed CBOR-first MJKTIX document model; architecture, lifecycle, threat model, API and CLI responsibilities; contributor workflow; and the phase-gated open-decision register.

**Approval boundary:** Phase 0 is documentation and design approval only. It does not freeze MJKTIX V1, settle the deferred decisions in Section 12, establish Majik Signature adapter compatibility, publish conformance vectors, implement source code, add CI, or claim a security audit. Those items remain owned by the phases identified in the roadmap and open-decision register.

