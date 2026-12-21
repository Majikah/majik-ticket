# MajikTicket Issuance, Presentation, and Redemption Lifecycle

**Status:** Phase 0 lifecycle proposal. Exact states and API method signatures are provisional.

## 1. Lifecycle at a glance

~~~text
Create / configure event authority
              |
              v
        Create ticket draft
              |
              v
    Freeze claims and signer policy
              |
              v
  Event-owner + issuer signatures
              |
              v
  Required staff co-signatures
              |
              v
  Optional / required holder acceptance
              |
              v
     Revalidate every required proof
              |
              v
    Seal envelope + event attestation
              |
              v
         Finalized .mjktix
              |
              v
          Distribute ticket
              |
              v
           Present / scan
              |
              v
      Parse (untrusted document)
              |
              v
   Verify signatures, trust, policy,
       profile, time, and status
              |
              v
      Atomic local redemption check
              |
              v
  Record receipt / decrement allowance
~~~

Not every ticket has holder acceptance, and the signature collection order may vary. Finalization is blocked until every mandatory and policy-required signature is present.

## 2. Event setup and trust provisioning

1. The organizer creates a MajikEvent instance.
2. MajikEvent creates or loads a dedicated event-scoped signing key through Majik Key. Private material remains within Majik Key's key-management boundary.
3. The event owner defines event identity, event validity, permitted issuer / staff signers, staff roles, signer groups, and the exact algorithm policy.
4. MajikEvent produces or updates an authenticated event manifest / roster.
5. The event-owner public key is provisioned to each offline verifier through an independently trusted setup process. The verifier must not accept a new event key merely because a ticket contains it.

The event manifest and trust-bundle format are later design gates. The event owner must authenticate every signer roster version and every key transition.

## 3. Ticket draft and policy freeze

The issuer creates a draft with:
- Ticket ID and event ID.
- Ticket profile and profile version.
- Profile-specific claims.
- Mandatory absolute expiry and optional not-before time.
- Usage mode: single, fixed-count, or unlimited-until-expiry.
- Bearer or holder-bound policy.
- Recipient-acceptance policy.
- Required issuer, event-owner, and staff signer policy.
- Exact required algorithm set and event roster / policy version.
- Namespaced public extensions, if any.

Relative durations may be accepted as input but must be normalized to an absolute expiresAt before signing. The ticket's security-relevant claims and proof policy are immutable after the first signature is collected.

## 4. Required signatures and co-signing

The event-owner signature is mandatory on every finalized ticket. It authenticates the ticket claims and the applicable policy snapshot.

The issuer signature is separately mandatory and identifies the actor responsible for issuing the ticket. Staff co-signers may be required by event policy.

Examples:
- **Standard entry:** event owner + issuer.
- **Two-person approval:** event owner + issuer + one named staff approver.
- **All managers:** event owner + issuer + all authorized signers in a designated group.
- **Threshold approval:** event owner + issuer + at least K distinct staff signers from an authenticated group.

The signer requirements and exact algorithm set are frozen before signatures are collected. Each signature is bound to the same canonical ticket payload and a purpose / role statement. A signer cannot be counted twice using duplicate records or aliases.

## 5. Holder acceptance

Holder acceptance is optional by default. A bearer ticket may be distributed and presented without a holder signature.

When acceptance is required:
- The recipient's signing identity must be known or enrolled under the issuer's policy.
- The acceptance statement is bound to the exact ticket ID, canonical payload digest, event, and acceptance purpose.
- The recipient signs locally through a key provider; private key material is not exported.
- The issuer revalidates the acceptance proof before finalization.

Acceptance does not prove legal identity, prevent copying, or alter ticket claims. If the desired workflow requires an unknown bearer to prove possession only at the gate, that is a separate challenge-response / holder-binding design and must not be conflated with pre-finalization acceptance.

## 6. Finalization

Before finalization, the issuer must:
1. Re-parse and revalidate the ticket payload.
2. Resolve the event-owner key and authenticated event signer roster.
3. Verify the mandatory event-owner and issuer signatures.
4. Verify all required staff signatures and any required holder acceptance.
5. Verify that every required signer completed every algorithm in the exact policy set.
6. Verify the validity interval, usage policy, profile, and policy version.
7. Apply the Majik Signature envelope seal after all required signature records are present.
8. Create a separate event-owner-signed finalization attestation over the exact sealed envelope and relevant ticket context.
9. Serialize the finalized document as deterministic CBOR.

The seal is not a signature and is not write protection. The finalization attestation is what cryptographically binds the event owner's authority to the exact sealed envelope.

A finalized ticket is immutable. A change to its claims, signer policy, validity, usage, or proofs requires a new ticket ID and a separate replacement / supersession relationship.

## 7. Distribution and presentation

The ticket may be distributed as a .mjktix file, QR / barcode representation, NFC payload, or an application-specific carrier. Any transport encoding must preserve the exact document bytes or an explicitly defined canonical representation.

A scanner first treats the input as untrusted bytes. Parsing checks format and structure only. A displayed name, event logo, QR payload, or embedded public key is not proof of authenticity.

## 8. Verification

The verifier independently resolves the event trust anchor and relevant event roster / manifest. It then checks:
- Container and protocol version.
- Bounded deterministic-CBOR structure and schema.
- Event identity and trusted event-owner key.
- Mandatory event-owner signature.
- Mandatory issuer signature and issuer authorization.
- Required staff signatures and signer uniqueness.
- Exact algorithm requirements, including all components of hybrid profiles.
- Holder binding and required acceptance.
- Majik Signature envelope seal.
- Event-owner finalization attestation over the exact sealed envelope.
- Ticket not-before and mandatory expiry.
- Profile-specific eligibility and caller context.
- Available cached revocation / cancellation evidence and its freshness.

The verifier returns structured results. It must distinguish malformed, untrusted, invalidly signed, policy-incomplete, not-yet-valid, expired, revoked, and otherwise ineligible tickets.

A valid cryptographic verification does not establish that the ticket has unused redemption allowance.

## 9. Redemption and local usage state

Redemption is a separate stateful operation. Given a verified ticket, the redeemer asks a durable store to atomically:
1. Load the current count for the ticket ID and coordination scope.
2. Reject an already-consumed single-use ticket or an exhausted limited-use ticket.
3. Confirm the ticket remains within its validity window and any required current policy.
4. Record the next redemption ordinal and a unique redemption ID.
5. Persist the receipt / ledger entry before reporting success.

The signed ticket itself is not modified. The redeemer may return a signed receipt for audit and later synchronization.

The local store enforces the limit only within its own shared state boundary. Two disconnected scanners may each accept the same copied ticket once. If global use limits are required, deployers must coordinate scanners, allocate non-overlapping quotas in advance, or synchronize through an authority.

## 10. Expiry, revocation, and replacement

- Expiry is determined by the signed absolute expiresAt; a valid signature does not extend it.
- Majik Signature's signature validUntil is a separate cryptographic bound. It must not be treated as the ticket's business expiry.
- Revocation or cancellation is represented by an authenticated status record / list, not by editing the original ticket.
- Offline verifiers can only apply revocation data they possess. The age and scope of that data must be visible.
- A replacement or amended ticket receives a new ID and a signed relationship to the prior ticket.
- A ticket already redeemed remains historically redeemed even if it later expires or is revoked; audit records must preserve the sequence of events.

## 11. Failure and immutability rules

- Missing event-owner signature: reject finalization and verification.
- Missing issuer signature: reject finalization and verification.
- Missing policy-required staff or holder proof: remain pending; never report finalized.
- Unsupported / partially satisfied algorithm set: fail closed.
- Invalid seal or finalization attestation: reject finalization and verification.
- Expired / not-yet-valid: cryptographic authenticity may still be reportable, but redemption is denied.
- Exhausted / duplicate redemption: preserve the valid ticket and report the stateful denial.
- Missing or stale trust / revocation evidence: report the limitation; do not silently assume current status.
- Any security-relevant ticket mutation after signing requires a new ticket and new proof bundle.
