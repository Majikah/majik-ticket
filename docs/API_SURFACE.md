# MajikTicket API Surface

**Status:** Phase 1 TypeScript contract scaffold implemented. Wire-format and cryptographic behavior remain phase-gated.

## 1. Root orchestrator

`MajikTicket` in `src/majik-ticket.ts` is the public root class. It owns an isolated `TicketProtocolRegistry`, `TicketProtocolDispatcher`, `TicketProfileRegistry`, and `MajikTicketFactory`.

- `createDraft(input)` validates profile/domain input and generates a UUIDv4 ticket ID before signing.
- `detectProtocol(input)` reads the structured MJKTIX format/version header and resolves one exact registered handler.
- `parse(input)` delegates to the selected protocol handler.
- `serialize(document)` delegates to the document's exact protocol handler.
- `registerProtocol(handler)` registers another isolated protocol generation; duplicate format/version entries are rejected.

The Phase 1 V1 handler registers version 1 but deliberately does not implement parsing or serialization. Header detection applies to already-decoded structured values; the binary format probe and V1 codec are Phase 2 tasks. No version fallback is permitted.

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

Phase 1 supplies contracts, validation, dispatch, and CLI routing only. Deterministic CBOR, V1 wire mapping, cryptographic issuance, proof collection, envelope sealing, cryptographic verification, authority-manifest serialization, and durable redemption storage are not implemented.
