# MajikTicket API Reference — Phase 1

**Status:** Phase 1 contract scaffold. This reference describes the TypeScript surface delivered by the scaffold; it does not claim that CBOR parsing, signing, cryptographic verification, or persistent storage adapters are implemented.

## Public entry point

Import `MajikTicket` from the package root. It is the protocol-aware orchestrator, not the immutable ticket document value.

```ts
import { MajikTicket } from "majik-ticket";

const sdk = new MajikTicket();
const draft = sdk.createDraft(input);
const protocol = sdk.detectProtocol({
  format: "MJKTIX",
  protocolVersion: 1
});
```

The orchestrator owns a profile registry, protocol registry, dispatcher, draft factory, issuer façade, and verifier façade. A store-backed redeemer may be injected. It reads the declared format/version and delegates to exactly one registered handler. Unknown versions fail closed; a parse error is never retried using another protocol.

The Phase 1 V1 handler recognizes the structured MJKTIX header but deliberately throws `OPERATION_NOT_IMPLEMENTED` for parse/serialize until Phase 2 implements the V1 schema and deterministic-CBOR boundary. Raw binary header detection is also Phase 2 work.

## Domain values and profile views

- `MajikTicketDraft` is a validated unsigned request. Its UUIDv4 `ticketId` is assigned before signing.
- `MajikTicketDocument` is an immutable parsed logical document and is always marked unverified.
- `FinalizedTicket` requires a structurally complete proof bundle, including distinct authority/issuer proof references and an authority-bound finalization-attestation reference; it is not trusted until cryptographic verification succeeds.
- `EventTicket`, `QueueTicket`, `BoardingPass`, `ReservationTicket`, `ClaimTicket`, and `AccessPass` are typed subclasses of the same document model.
- `TicketProfileRegistry` validates known built-in and application-defined profile/version pairs. Unknown critical profiles fail closed.

Event-specific `eventId` and `scheduleRevisionAtIssue` remain in the EventTicket profile. Live schedule context is resolved through the generic `AuthorityContextResolver`; MajikTicket does not import MajikEvent.

## Identity and digest contracts

`EventId`, `TicketId`, and `RedemptionId` are UUIDv4-branded values. `AuthorityId`, `IssuerId`, `SignerId`, authority key IDs, and verifier IDs are separate opaque types. The default identifier provider uses Web Crypto only; an injected random-byte source is available for deterministic tests.

Digest values are `MajikHash` instances from `@majikah/majik-signature`. The initial helper and validators select `hash:sha3-512` explicitly. MajikTicket adds no hash registry and does not reinterpret `MajikKey.fingerprint`.

## Services and provider ports

- `MajikTicketFactory` creates validated drafts and assigns the ticket UUID before signatures.
- `MajikTicketIssuer` delegates issuance/signature collection/finalization to an injected `TicketIssuerPort`.
- `MajikTicketVerifier` delegates stateless trust/signature/context verification to an injected `TicketVerifierPort`.
- `MajikTicketRedeemer` requires a valid verification result for the exact ticket and then calls the injected atomic `RedemptionStore`.
- `TicketAuthorityProvider`, `SignerProvider`, `TrustResolver`, `AuthorityContextResolver`, `ClockProvider`, and `RedemptionStore` are infrastructure ports.

No provider contract accepts or returns private-key bytes. The library does not include a concrete Majik Key signer, trust store, clock service, or redemption database in Phase 1.

## Errors and results

The public `MajikTicketError` hierarchy exposes stable codes. Verification is a discriminated union of valid, invalid, expired, not-yet-valid, revoked, untrusted, policy-incomplete, and indeterminate outcomes. Redemption is a separate discriminated result; it cannot be reached with a failed verification result through the typed redeemer API.

## CLI shell

The `majiktix` and `majik-ticket` executable aliases use Commander and route to injected handlers. When a handler is absent, the CLI emits a JSON `not_implemented` outcome and exit code 3. It does not create output files or claim that an operation succeeded.
