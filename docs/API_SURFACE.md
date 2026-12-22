# MajikTicket API Surface

**Status:** Phase 1 contracts, Phase 2 V1 binary/JSON normalization, and typed display metadata with immutable replacement are implemented in the current candidate. Maintainer-run typecheck/build/tests and cross-runtime byte-parity remain release gates. The package currently declares Node.js `>=22.12.0`; no additional JavaScript runtime is claimed as supported. Cryptographic verification and issuance remain phase-gated.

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
