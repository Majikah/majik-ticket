# MajikTicket API Surface

**Status:** Phase 1 contracts and the Phase 2 V1 implementation candidate are delivered. The maintainer confirmed clean install, typecheck, build, and full Vitest suite pass on the declared Node.js `>=22.12.0` runtime. No additional JavaScript runtime is claimed. Phase 3 now includes a MajikKey-backed signer/authority provider; issuance orchestration, envelope finalization, and trusted verification remain incomplete.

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

The implementation exports `MajikTicketFactory`, `MajikTicketIssuer`, `MajikTicketVerifier`, and `MajikTicketRedeemer`. Issuer and verifier services delegate to injected implementation ports; without those Phase 3/4 implementations they fail explicitly. The redeemer requires a successful verification result for the same ticket and delegates atomic usage consumption to `RedemptionStore`.

The infrastructure ports are `TicketAuthorityProvider`, `SignerProvider`, `TrustResolver`, `AuthorityContextResolver`, `ClockProvider`, and `RedemptionStore`. Private-key material is not part of any ticket or provider result.

## 4. Identity and algorithm agility

- `EventId`, `TicketId`, and `RedemptionId` are distinct UUIDv4-branded identifiers.
- Authority, issuer, signer, key-entry, and verifier identifiers remain distinct opaque types.
- Digest values alias the public Majik Signature `MajikHash` class. Algorithm support is resolved through Majik Signature's registry; MajikTicket introduces no second hash/algorithm registry.
- Ticket signer policies require distinct authority and issuer signer/key identities and an explicit exact algorithm set.
- Staff policy supports none, explicit signer IDs, all-of group, and threshold group forms.

## 5. Scope boundary

Phase 2 supplies the deterministic-CBOR core, strict MJKTIX V1 binary mapper/dispatcher, JSON normalization/inspection, adversarial parser tests, and fixed profile/policy payload-digest vectors. Parsing and structural proof consistency do not establish cryptographic authenticity. Cryptographic issuance, signer proof collection, ticket-signature verification, trust-manifest verification, and global redemption coordination remain later phases.


## Majik Key signing provider

`MajikKeySigningProvider` implements `SignerProvider` and `TicketAuthorityProvider`. Configure signer IDs, authority key IDs, roles, MajikKey account handles, and optional per-signer algorithm restrictions. Authority IDs map only to authority-role signer bindings.

- `resolveSigner()` and `resolveAuthority()` return public descriptors only.
- `sign()` accepts issuer, staff, and holder purposes. `signAuthority()` accepts ticket-authority and finalization-attestation purposes.
- Each request is checked against the configured signer role, authority key ID, and allowed signature algorithms.
- Signing uses Majik Signature V2 with the exact requested algorithm set and SHA3-512 content hashing. The returned opaque evidence wraps the V2 record JSON.
- The V2 signed `contentType` includes the requested ticket purpose. It is an application marker, not a trust assertion or a claim that the proposed MJKTIX media type is registered.
- The bound MajikKey must already be unlocked. The adapter does not call raw private-key getters and does not unlock or lock accounts implicitly.

This provider is only the key-operation boundary. It does not authenticate a signer roster, establish trust, construct an envelope policy, collect a complete proof set, seal an envelope, create the finalization attestation, or finalize a ticket. See [Phase 3 execution plan](PHASE_3_PLAN.md).\n\n## V1 issuance snapshot and signing transcript\n\n`MajikTicketIssuanceSnapshotFactory` captures a validated `MajikTicketDraft` as an immutable V1 issuance snapshot. Its injected `ClockProvider` supplies `issuedAt`; the draft's `createdAt` remains an authoring timestamp. The factory reuses `buildCanonicalTicketPayloadBytes()` and calculates one SHA3-512 `MajikHash` over those exact bytes.\n\nCall `snapshot.toCanonicalPayloadBytes()` for a defensive copy of the canonical V1 payload, `snapshot.payloadDigest` for its digest, and `snapshot.toDocumentData()` for detached data. `snapshot.createSignatureTranscript("ticket-authority" | "ticket-issuer")` creates a versioned, domain-separated deterministic-CBOR transcript that binds the purpose, role, policy-selected signer ID/key ID, exact algorithm set, and shared payload digest. The returned transcript's `toSignatureRequest()` method produces the request accepted by the signer-provider ports.\n\nThe current builder is deliberately limited to mandatory authority and issuer signatures. It does not authenticate the signer roster or build staff, holder, envelope-seal, or finalization-attestation proofs.\n