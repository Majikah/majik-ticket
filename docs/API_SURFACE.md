# MajikTicket Proposed API Surface

**Status:** Phase 0 proposal. Names and responsibilities are provisional; exact TypeScript signatures are Phase 1 work.

This document describes intended public boundaries. It is not an implementation reference and must not be used to infer that an operation is currently available.

## 1. Core value types

### MajikTicketDraft

A validated, unsigned issuance request. It contains intended ticket claims, profile, authority context, usage policy, validity, holder policy, and signer-policy snapshot. It is not a ticket and cannot be verified or redeemed as one.

### MajikTicket

An immutable ticket document value. A parsed instance is untrusted until verification succeeds. A finalized instance includes the required proof bundle, envelope seal, and finalization attestation.

### Ticket profile types

Proposed typed profiles include:
- EventTicket
- QueueTicket
- BoardingPass
- ReservationTicket
- ClaimTicket
- AccessPass

These are typed views / specializations of the common ticket model, not separate independent security protocols. Profile registration defines profile schema, validation, and typed projection. A profile cannot bypass authority signature, issuer signature, validity, or usage requirements.

## 2. Factories and services

| API | Proposed responsibility |
|---|---|
| MajikTicketFactory | Create validated drafts; parse JSON, CBOR, or complete .mjktix bytes; serialize canonical CBOR and inspection JSON. |
| MajikTicketIssuer | Coordinate mandatory authority and issuer signatures, policy-required staff signatures, optional holder acceptance, and finalization. |
| MajikTicketVerifier | Verify format, authority trust, signatures, signer policy, algorithm requirements, seal, attestation, time, profile, and holder policy. |
| MajikTicketRedeemer | Evaluate stateful use limits and atomically record a redemption through an injected store. |
| TicketProfileRegistry | Resolve known profile handlers and reject unsupported critical profiles. |
| TicketAuthorityProvider | Supply authority ID, trusted authority-key descriptor, authority policy / roster snapshot, and authority signing operation. |
| AuthorityContextResolver | Supply an authenticated, versioned profile-context snapshot and report its freshness / chain status; MajikEvent implements the event-specific behavior. |
| SignerProvider | Resolve signer identity and request signatures without exporting private-key bytes. |
| RedemptionStore | Persist and atomically consume ticket redemption allowance. |
| ClockProvider | Supply current time for deterministic, testable validity checks. |
| TrustResolver | Resolve authority and delegated signer trust from local trusted configuration. |

## 3. Proposed model outline

The logical model is expected to include:

- TicketIdentity: ticket ID, authority ID, issuer ID, profile ID; event ID remains event-profile data.
- TicketValidity: issued-at, optional not-before, mandatory expires-at.
- TicketUsagePolicy: single, limited-count, or unlimited-until-expiry mode.
- TicketSigningPolicy: mandatory authority and issuer roles plus optional staff requirements.
- TicketAlgorithmPolicy: exact authority-selected required algorithm identifiers.
- TicketHolderPolicy: bearer, bound-holder, or required recipient acceptance.
- TicketProfileData: typed profile claims, bounded and schema-versioned.
- TicketProofBundle: Majik Signature envelope, holder acceptance when required, and finalization attestation.
- TicketVerificationResult: structured validity, trust, signer, algorithm, expiry, and policy findings.
- RedemptionResult: successful consumption, remaining allowance, duplicate / exhausted state, and receipt reference.

All security-relevant claims must be included in the canonical signed payload or authenticated by a separately defined proof. Mutable redemption state is not embedded as an editable counter in the ticket.

## 4. Issuance and verification outline

Conceptual usage (not a frozen API):

~~~ts
const draft = MajikTicketFactory.createDraft({
  authorityId: "authority-opaque-id",
  profile: { id: "event-entry", version: 1 },
  profileData: { eventId: "event-opaque-id", scheduleRevisionAtIssue: 1, admission: "general" },
  validity: {
    notBefore: "2027-04-01T09:00:00Z",
    expiresAt: "2027-04-01T18:00:00Z"
  },
  usage: { mode: "single" },
  // Profile-specific claims are validated by the registered profile handler.
});

const pending = await issuer.issue(draft);
// Required team / holder proofs may still be pending.
const finalized = await issuer.finalize(pending);

const ticket = MajikTicketFactory.parse(await readFile("./ticket.mjktix"));
const verification = await verifier.verify(ticket, {
  eventId: "event-opaque-id",
  gateId: "north-gate"
});

// Verification does not consume the ticket.
const redemption = await redeemer.redeem(ticket, verification);
~~~

The example illustrates responsibilities only. It does not prescribe final method names, required fields, or synchronous / asynchronous boundaries.

## 5. MajikEvent integration and dependency direction

The planned MajikEvent package should compose Majik Key and MajikTicket:

- MajikEvent creates or loads the event-scoped authority key through Majik Key.
- MajikEvent maintains its event-authority manifest, key identity, roster, signing policy, and schedule revision history.
- MajikEvent implements MajikTicket's `TicketAuthorityProvider` and `AuthorityContextResolver` ports.
- MajikTicket calls the provider for authority signing and consumes validated context snapshots from the resolver, but it does not depend on the MajikEvent package.
- Ticket issuer and staff keys are resolved through signer-provider interfaces backed by Majik Key or an application-managed provider.
- The authority signature remains mandatory regardless of the selected staff policy.

The root authority key and every actor's own signer key remain separate roles. Event owner is the event-profile name for the root authority signer; it is not a separate additional signing role. A staff signer cannot satisfy the authority role.

### 5.1 Event rescheduling and ticket amendments

The organizer-facing reschedule API belongs to MajikEvent, not to the generic MajikTicket class. MajikEvent updates the existing event identity and publishes a separately signed, append-only schedule amendment containing the new schedule revision and predecessor digest. It does not create a new MajikEvent or require existing tickets to be reissued for an ordinary date change.

MajikTicket exposes a generic `AuthorityContextResolver` port. For an event-entry ticket, MajikEvent implements that port and returns the authenticated current event context, including update-chain status and freshness. Event-specific schedule fields are not modeled as universal MajikTicket fields.

The event update does not extend the signed ticket expiry. If the new schedule falls within `expiresAt`, the original ticket remains eligible under the updated event context. If it falls beyond `expiresAt`, the initial V1 behavior is a replacement ticket with a new ID and signed supersession relationship. A future ticket-level amendment facility may support specific allow-listed changes, initially considered for expiry extension, but only as a separate signed document referencing the original ticket digest and prior amendment digest. The original .mjktix bytes and proof bundle are never modified.

Do not implement `event.reschedule()` by appending co-signatures to the ticket or re-sealing the old envelope. The event update and ticket authorization are separate signed objects.
## 6. Trust and result semantics

- A parser returns a structurally parsed but untrusted document.
- A verifier evaluates cryptographic authenticity and contextual eligibility.
- A redeemer additionally checks and writes durable usage state.
- An expired but authentic ticket should be distinguishable from an invalidly signed ticket where the cryptographic SDK permits archival verification.
- A valid ticket whose redemption allowance is exhausted is not redeemable.
- Stale trust or revocation inputs must be reported explicitly.
- A boolean convenience method may be provided, but the detailed result remains the source of truth.

## 7. Error model

The Phase 1 design should define stable error categories such as:

- INVALID_TICKET
- UNSUPPORTED_PROTOCOL_VERSION
- UNSUPPORTED_PROFILE
- INVALID_CBOR
- INPUT_LIMIT_EXCEEDED
- UNTRUSTED_EVENT
- UNAUTHORIZED_ISSUER
- MISSING_REQUIRED_SIGNATURE
- INVALID_SIGNATURE
- SIGNER_POLICY_NOT_SATISFIED
- UNSUPPORTED_ALGORITHM
- ALGORITHM_POLICY_MISMATCH
- INVALID_SEAL
- INVALID_FINALIZATION_ATTESTATION
- NOT_YET_VALID
- TICKET_EXPIRED
- TICKET_REVOKED
- REDEMPTION_EXHAUSTED
- DUPLICATE_REDEMPTION
- REDEMPTION_STORE_ERROR
- TRUST_DATA_STALE

Names are illustrative and must be reconciled with the implementation's typed error hierarchy.

## 8. Design constraints

- No public method returns private key material.
- No parser or verifier requires a network call.
- No redeemer claims global offline uniqueness outside its configured state-coordination scope.
- No API silently changes ticket claims after signatures are collected.
- No profile bypasses the common security requirements.
- No new protocol generation is implemented by adding branches to the V1 handler; it receives a separate handler.
