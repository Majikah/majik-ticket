# MajikTicket API Surface

**Status:** Phase 1 contracts, Phase 2 MJKTIX V1 document handling, and Phase 3 multi-party issuance are delivered. Phase 4's consumer-side V1 verification implementation is included in the current review PR and awaits maintainer validation. The currently declared runtime remains Node.js `>=22.12.0`; no additional JavaScript runtime is claimed. Concrete root trust, manifest/key lifecycle, and durable redemption remain separate responsibilities.

## 1. Root orchestrator

`MajikTicket` in `src/majik-ticket.ts` is the public root class. It owns an isolated `TicketProtocolRegistry`, `TicketProtocolDispatcher`, `TicketProfileRegistry`, and `MajikTicketFactory`.

- `createDraft(input)` validates profile/domain input and generates a UUIDv4 ticket ID before signing.
- `detectProtocol(input)` reads the structured MJKTIX format/version header and resolves one exact registered handler.
- `parse(input)` parses deterministic-CBOR bytes through the exact registered protocol/container handler.
- `serialize(document)` writes a finalized binary ticket through the document's exact protocol/container handler.
- `parseJSON(input)` normalizes a materialized JSON-compatible document through the same V1 domain model and canonical payload builder.
- `parseJSONText(text)` performs strict, duplicate-aware JSON text parsing before JSON normalization.
- `serializeJSON(document)` returns a normalized secondary inspection object; it is not a canonical payload or binary serialization.
- `registerProtocol(handler)` registers another isolated protocol generation; duplicate format/protocol/container tuples are rejected.

The V1 handler implements binary and JSON object/text parsing and JSON inspection. All inputs use exact `(format, protocolVersion, containerVersion)` dispatch without version fallback. Use `parseJSONText` rather than `JSON.parse` when duplicate JSON member names must be detected.

## 2. Domain model

The root orchestrator is distinct from the immutable `MajikTicketDocument` value. The main values are:

- `MajikTicketDraft`: validated, unsigned input; cannot be verified or redeemed.
- `MajikTicketDocument`: immutable parsed logical document; always unverified.
- `FinalizedTicket`: document with a structurally complete proof bundle; still requires independent verification.
- Profile subclasses: `EventTicket`, `QueueTicket`, `BoardingPass`, `ReservationTicket`, `ClaimTicket`, and `AccessPass`.

Built-in profile data is typed and validated through `TicketProfileRegistry`. Event-specific identity/schedule revision fields remain inside the EventTicket profile.

## 3. Service and provider boundaries

The implementation exports `MajikTicketFactory`, `MajikTicketIssuer`, `MajikTicketIssuanceSnapshotFactory`, and `MajikTicketIssuanceCoordinator`, as well as the Phase 4 verifier and Phase 5 redeemer service contracts. `MajikTicketIssuanceCoordinator` implements `TicketIssuerPort` and owns V1 pending-proof collection, finalization, envelope sealing, and authority attestation.

The narrow infrastructure ports include `TicketAuthorityProvider`, `SignerProvider`, `TrustResolver`, `AuthorityContextResolver`, `AuthoritySignerRosterResolver`, `HolderSignerResolver`, `TicketStatusResolver`, `TicketEligibilityEvaluator`, `ClockProvider`, and `RedemptionStore`. `MajikTicketVerificationService` rebuilds the canonical V1 payload, verifies each Majik Signature V2 record against independently resolved public keys, verifies the envelope seal and authority finalization attestation, then evaluates time, status, authority context, holder binding, and caller eligibility. MajikTicket accepts public-key descriptors separately from trust configuration. Private-key material is not part of any ticket or provider result.

The roster, status, and authority-context resolvers are trust-bearing adapters: the host must authenticate manifests / revision chains / status evidence against independently provisioned trust and return explicit stale, missing, forked, or invalid outcomes. The core verifier performs no network requests. See [Offline verification integration](OFFLINE_VERIFICATION.md) and [Phase 4 plan](PHASE_4_PLAN.md).

## 4. Identity and algorithm agility

- `EventId`, `TicketId`, and `RedemptionId` are distinct UUIDv4-branded identifiers.
- Authority, issuer, signer, key-entry, and verifier identifiers remain distinct opaque types.
- Digest values alias the public Majik Signature `MajikHash` class. Algorithm support is resolved through Majik Signature's registry; MajikTicket introduces no second hash/algorithm registry.
- Ticket signer policies require distinct authority and issuer signer/key identities and an explicit exact algorithm set.
- Staff policy supports none, explicit signer IDs, all-of group, and threshold group forms.

## 5. Scope boundary

Phase 2 supplies the deterministic-CBOR core, strict MJKTIX V1 mapper/dispatcher, JSON normalization/inspection, adversarial parser tests, and payload-digest vectors. PR #20 supplies an end-to-end V1 issuance coordinator, authenticated-roster resolver boundary, proof collection, cryptographic V2 record verification, envelope policy/seal, and separate authority finalization attestation. Parsing remains distinct from consumer-side authenticity verification; durable redemption and the concrete trust-anchor / signed-manifest lifecycle remain later phases.


## Majik Key signing provider

`MajikKeySigningProvider` implements `SignerProvider` and `TicketAuthorityProvider`. Configure signer IDs, authority key IDs, roles, MajikKey account handles, and optional per-signer algorithm restrictions. Authority IDs map only to authority-role signer bindings.

- `resolveSigner()` and `resolveAuthority()` return public descriptors only.
- `sign()` accepts issuer, staff, and holder purposes. `signAuthority()` accepts ticket-authority and finalization-attestation purposes.
- Each request is checked against the configured signer role, authority key ID, and allowed signature algorithms.
- Signing uses Majik Signature V2 with the exact requested algorithm set and SHA3-512 content hashing. The returned opaque evidence wraps the V2 record JSON.
- The V2 signed `contentType` includes the requested ticket purpose. It is an application marker, not a trust assertion or a claim that the proposed MJKTIX media type is registered.
- The bound MajikKey must already be unlocked. The adapter does not call raw private-key getters and does not unlock or lock accounts implicitly.

This provider is only the key-operation boundary. It returns signer public-key descriptors, optional principal/scope/activation metadata, and bound-holder resolution, but it does not authenticate a roster or establish a trust anchor. The issuance coordinator combines the provider with injected roster and trust resolvers. See [Phase 3 execution plan](PHASE_3_PLAN.md).

## V1 issuance snapshot and signing transcript

`MajikTicketIssuanceSnapshotFactory` captures a validated `MajikTicketDraft` as an immutable V1 issuance snapshot. Its injected `ClockProvider` supplies `issuedAt`; the draft's `createdAt` remains an authoring timestamp. The factory reuses `buildCanonicalTicketPayloadBytes()` and calculates one SHA3-512 `MajikHash` over those exact bytes.

Call `snapshot.toCanonicalPayloadBytes()` for a defensive copy of the canonical V1 payload, `snapshot.payloadDigest` for its digest, and `snapshot.toDocumentData()` for detached data. `snapshot.createSignatureTranscript()` creates purpose-specific, domain-separated transcripts for authority, issuer, staff, and holder roles. All reuse the same canonical payload digest and exact policy algorithms. The finalization attestation is separate and binds the sealed envelope and proof context.

## Authority roster and holder ports

`AuthoritySignerRosterResolver.resolveRoster(authorityId, expected)` returns an explicit `authenticated`, `missing`, `stale`, or `invalid` result. The `authenticated` state is a trust assertion by the host integration; that implementation must verify the roster signature and key-transition chain against an independently configured trust anchor. MajikTicket recomputes `createAuthoritySignerRosterDigest()`, verifies the returned authority/version/digest/validity window, checks every descriptor, and cross-checks selected signers against `TrustResolver` and `SignerProvider`.

`HolderSignerResolver.resolveHolderSigner(holderRef, expectedFingerprint)` resolves an enrolled public holder descriptor for bound-holder acceptance. The configured signer provider must return the same descriptor and fingerprint. Bearer tickets do not use this port.

## V1 issuance coordinator

`MajikTicketIssuanceCoordinator` is constructed with `SignerProvider`, `TicketAuthorityProvider`, `TrustResolver`, and `AuthoritySignerRosterResolver`, plus optional holder resolver, clock, profile registry, or snapshot factory. Its main methods are:

- `issue(draft)`: freezes the V1 payload, resolves trust and roster policy, establishes the envelope policy, collects the mandatory issuer and authority signatures, and returns a pending handle.
- `collectSignature(pending, signerId)`: collects one authorized staff or holder signature and returns a new pending handle; the prior handle is consumed.
- `finalize(pending)`: revalidates authorization, verifies all proofs, seals the envelope, produces the authority finalization attestation, and returns an immutable but still consumer-unverified `FinalizedTicket`.

Threshold staff policy accepts any K distinct signers from the authenticated N-member group. The coordinator rejects incomplete mandatory/policy-required proof sets, mismatched identities, duplicate signer slots, unsupported/incomplete algorithms, signature-purpose substitution, expiry beyond ticket validity, and invalid envelope policy/seal state.

A host may compose it through the existing `MajikTicketIssuer` facade or inject it directly as the `TicketIssuerPort` implementation. MajikTicket has no MajikEvent import; MajikEvent implements the generic ports in its own package.
