# MajikTicket Issuance, Presentation, and Redemption Lifecycle

**Status:** V1 issuance (PRs #18–#20), consumer verification (PR #22), durable local redemption (PR #25), and the Phase 6 authority-trust lifecycle (PR #26) are implemented. Phase 7 regression coverage (PRs #27–#28), the initial SDK-backed CLI workflows (PR #30), and the explicit metadata-refresh service with its Node HTTPS provider (PR #31) are also merged. The consolidated Phase 7 implementation on this branch adds resumable signing sessions, operational `issue`/`cosign`/`finalize`, ledger diagnostics/export, structural unverified trust inspection, and expanded profile/parser tests. Production host-provider configuration, trusted authority-bundle import/checkpoint policy, live network/DNS integration, session anti-clone enforcement, and remaining release coverage remain open.

## 1. Lifecycle at a glance

~~~text
Create / configure ticket authority
              |
              v
        Create ticket draft
              |
              v
    Freeze claims and signer policy
              |
              v
  Ticket-authority + issuer signatures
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
    Seal envelope + authority attestation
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
3. For EventTicket, the event authority defines event identity and schedule context, permitted issuer / staff signers, staff roles, signer groups, and the exact algorithm policy.
4. MajikEvent produces or updates an authenticated authority manifest / roster.
5. The authority public key is provisioned to each offline verifier through an independently trusted setup process. The verifier must not accept a new authority key merely because a ticket contains it.

The ticket library now consumes an authority-authenticated roster through `AuthoritySignerRosterResolver` and independently checks the authority and selected signer descriptors through `TrustResolver`. The host integration must authenticate every roster version and key transition against an independently provisioned trust anchor; the concrete manifest-signature verifier, root trust store, revocation, and key-transition procedure remain host / Phase 6 work.

## 3. Ticket draft and policy freeze

The issuer creates a draft with:
- Factory-generated UUIDv4 `TicketId` and ticket-authority ID; UUIDv4 `eventId` and schedule revision are event-entry profile claims.
- Ticket profile and profile version.
- Profile-specific claims.
- Mandatory absolute expiry and optional not-before time.
- Usage mode: single, fixed-count, or unlimited-until-expiry.
- Bearer or holder-bound policy.
- Recipient-acceptance policy.
- Required issuer, authority, and staff signer policy.
- Exact required algorithm set and authority roster / policy version.
- Namespaced public extensions, if any.

The factory generates the random UUIDv4 `TicketId` before signing begins. MajikEvent generates and retains a UUIDv4 `eventId` for each event occurrence. Both IDs are independent of the signing key. Digest-valued claims use Majik Signature's algorithm-tagged `MajikHash` representation, not untyped digest strings.

Relative durations may be accepted as input but must be normalized to an absolute expiresAt before signing. The ticket's security-relevant claims and proof policy are immutable after the first signature is collected.

## 4. Required signatures and co-signing

The authority signature is mandatory on every finalized ticket. It authenticates the ticket claims and the applicable policy snapshot.

The issuer signature is separately mandatory and identifies the actor responsible for issuing the ticket. Staff co-signers may be required by authority policy.

Examples:
- **Standard entry:** ticket authority + issuer.
- **Two-person approval:** ticket authority + issuer + one named staff approver.
- **All managers:** ticket authority + issuer + all authorized signers in a designated group.
- **Threshold approval:** ticket authority + issuer + at least K distinct staff signers from an authenticated group.

The signer requirements and exact algorithm set are frozen before signatures are collected by `MajikTicketIssuanceCoordinator`. Authority, issuer, staff, and holder statements are bound to the same canonical payload with distinct domain-separated purpose/role transcripts. The issuer establishes the Majik Signature V2 envelope policy before signing; the coordinator verifies exact algorithm sets and rejects duplicate signer IDs, key IDs, and fingerprints. Explicit and all-of policies require each configured signer; threshold accepts any K distinct eligible signers from the authenticated N-member group.

## 5. Holder acceptance

Holder acceptance is optional by default. A bearer ticket may be distributed and presented without a holder signature.

When acceptance is required:
- The recipient's signing identity must be known or enrolled under the issuer's policy.
- The acceptance statement is bound to the exact ticket ID, canonical payload digest, authority context, and acceptance purpose.
- The recipient signs locally through a key provider; private key material is not exported.
- The issuer revalidates the acceptance proof before finalization.

Acceptance does not prove legal identity, prevent copying, or alter ticket claims. If the desired workflow requires an unknown bearer to prove possession only at the gate, that is a separate challenge-response / holder-binding design and must not be conflated with pre-finalization acceptance.

## 6. Finalization

Before finalization, `MajikTicketIssuanceCoordinator` performs the following checks and operations:
1. Re-parse and revalidate the ticket payload.
2. Resolve the authority key and authority-authenticated signer roster.
3. Verify the mandatory authority and issuer signatures.
4. Verify all required staff signatures and any required holder acceptance.
5. Verify that every required signer completed every algorithm in the exact policy set.
6. Verify the validity interval, usage policy, profile, and policy version.
7. Apply the Majik Signature envelope seal after all required signature records are present.
8. Create a separate authority-signed finalization attestation over the exact sealed envelope and relevant ticket context.
9. Construct the immutable `FinalizedTicket` with the complete proof bundle; deterministic V1 CBOR serialization repeats structural purpose, role, identity, envelope policy/seal, and expiry checks.

The seal is not a signature and is not write protection. The finalization attestation cryptographically binds the authority to the exact sealed envelope, ticket ID, canonical payload digest, policy/roster references, signer proofs, algorithm set, and expiry. The ticket is still marked unverified until a consumer runs Phase 4 verification against its own trusted authority configuration.

A finalized ticket is immutable. A change to its claims, signer policy, usage, holder binding, or proof bundle is never made in place. The ordinary event-reschedule path is a separately signed authority-context update, not a ticket change. If a change exceeds the ticket's immutable validity boundary, V1 requires a replacement ticket with a new ID and a signed supersession relationship.

## 7. Distribution and presentation

The ticket may be distributed as a .mjktix file, QR / barcode representation, NFC payload, or an application-specific carrier. Any transport encoding must preserve the exact document bytes or an explicitly defined canonical representation.

A scanner first treats the input as untrusted bytes. Parsing checks format and structure only. A displayed name, event logo, QR payload, or embedded public key is not proof of authenticity.

## 8. Verification

The consumer verifier is `MajikTicketVerificationService`, composed behind `MajikTicketVerifier`. A parsed `MajikTicketDocument` remains unverified until the verifier completes the full process. The SDK does not fetch trust or event state; the host supplies local resolvers.

The Phase 4 verifier then checks:
- Exact `MJKTIX` V1 dispatch and finalized proof-bundle structure.
- Rebuilt canonical payload bytes and their SHA3-512 digest.
- Independently trusted authority identity and the exact authenticated roster version / digest pinned by the ticket.
- Mandatory authority and issuer signatures, plus every policy-required staff signature.
- Role / purpose separation, distinct signer and key identities, and the exact algorithm set (including all hybrid components).
- Majik Signature V2 issuer-policy integrity and envelope seal.
- The separate authority finalization attestation over the exact sealed envelope.
- Optional / required holder acceptance and the authenticated presenting-holder fingerprint for bound-holder tickets.
- Signed issuance, not-before, and mandatory expiry times under an injected clock and bounded skew policy.
- Current authenticated ticket status / revocation evidence.
- Current authority-context revision, including stale, missing, incomplete, forked, and invalid chain states.
- Profile and caller-context eligibility through an injected `TicketEligibilityEvaluator` where required.

The verifier returns structured outcomes: valid, invalid, ineligible, not-yet-valid, expired, revoked, untrusted, policy-incomplete, or indeterminate. Stale or missing trust/status/context data never becomes a pass. The verifier does not claim to establish unused redemption allowance.

The host must install the root anchor and rollback checkpoint independently and authenticate roster manifests, status/revocation records, holder identity, and authority-context revision chains. Phase 6 supplies authority-record codecs and trust-lifecycle validation; it does not automatically provision the host's root, protect its private keys, fetch updates, or authenticate a remote transport.

## 9. Redemption and local usage state

Redemption is a separate stateful operation. Given a verified ticket, the redeemer asks a durable store to atomically:
1. Load the current count for the ticket ID and coordination scope.
2. Reject an already-consumed single-use ticket or an exhausted limited-use ticket.
3. Confirm the ticket remains within its validity window and any required current policy.
4. Atomically allocate the next one-based ordinal and record a unique redemption ID.
5. Sign a domain-separated receipt with the configured local redemption-operator key.
6. Persist the receipt and ledger entry in the same atomic operation before reporting success.

The signed ticket itself is not modified. The redeemer returns the signed receipt only after the store has durably committed it. An exact retry with the same persisted attempt returns the original receipt without consuming another use or signing a replacement receipt. Receipt import must authenticate both the receipt signer and its binding to the original ticket.

The reference `FileRedemptionStore` enforces the limit among cooperating processes on the same host and local filesystem. It uses a same-host lock file and atomic ledger replacement; it is not intended for arbitrary network shares or multi-host coordination. Two disconnected scanners may each accept the same copied ticket once. If global use limits are required, deployers must use a correctly coordinated shared transactional backend or an explicitly designed authenticated quota-allocation model. Phase 6 receipt reconciliation can identify conflicts after exchange; it does not retroactively prevent two disconnected scanners from accepting a copy.

## 10. Expiry, revocation, and replacement

- Expiry is determined by the signed absolute expiresAt; a valid signature does not extend it.
- Majik Signature's signature validUntil is a separate cryptographic bound. It must not be treated as the ticket's business expiry.
- Revocation or cancellation is represented by an authenticated status record / list, not by editing the original ticket.
- Offline verifiers can only apply revocation data they possess. The age and scope of that data must be visible.
- A replacement ticket receives a new ID and a signed relationship to the prior ticket. A future ticket-amendment record, if approved, is a separate signed document and never rewrites the base ticket.
- A ticket already redeemed remains historically redeemed even if it later expires or is revoked; audit records must preserve the sequence of events.

## 11. Event rescheduling and authority-context updates

A normal postponement or date/time change is a change to event context, not a change to each issued ticket.

1. The organizer calls the future MajikEvent reschedule/update operation on the existing event identity. The UUIDv4 `eventId` remains stable; operational signing keys may rotate only through an authenticated transition chain.
2. MajikEvent creates a new signed schedule-amendment record. It includes a new monotonic schedule revision, the prior revision and digest, issue/effective timestamps, and the replacement schedule. Additional staff approvals follow the authenticated event policy.
3. MajikEvent retains the prior amendment history and publishes the new record (or a verifiable chain / checkpoint) to scanners and trusted clients.
4. The event-entry ticket profile identifies the event and the schedule revision at issuance. MajikTicket asks the injected authority-context resolver for the latest authenticated event context.
5. A verifier uses the latest valid schedule while reporting whether its local update state is current, stale, incomplete, missing, or invalid. Offline scanners must be provisioned with updates before entry; stale state must never be silently described as current.

The schedule amendment does not change the ticket's `expiresAt`, usage count, holder binding, or other signed entitlement claims. Organizers should set `expiresAt` to the last permitted admission instant, including a deliberate grace period, rather than equating it mechanically with the original event start.

If the rescheduled event remains within the ticket's signed validity window, existing tickets stay usable without reissuance. If it moves beyond `expiresAt`, V1 rejects the expired ticket; only affected tickets need a replacement with a new ticket ID and an authenticated supersession link. A future ticket-scoped expiry amendment may remove that edge case, but must be a separate signed amendment document with digest chaining and a frozen signer policy. It must not be appended to or substituted into the original file.

A cancellation is a separate signed event-status update, not a schedule amendment and not a ticket rewrite.


## 12. Failure and immutability rules

- Missing authority signature: reject finalization and verification.
- Missing issuer signature: reject finalization and verification.
- Missing policy-required staff or holder proof: remain pending; never report finalized.
- Unsupported / partially satisfied algorithm set: fail closed.
- Invalid seal or finalization attestation: reject finalization and verification.
- Expired / not-yet-valid: cryptographic authenticity may still be reportable, but redemption is denied.
- Exhausted / duplicate redemption: preserve the valid ticket and report the stateful denial.
- Missing or stale trust / revocation evidence: report the limitation; do not silently assume current status.
- Any security-relevant ticket mutation after signing requires a new ticket and new proof bundle.


## Identifier and digest handling

A UUIDv4 ticket ID is generated once from a CSPRNG before the canonical payload is signed; parsing and re-serialization preserve it. Replacements receive new UUIDv4 ticket IDs. Event IDs are also UUIDv4 values and survive ordinary schedule amendments and operational-key rotation. Payload, roster, envelope, amendment, and document digests use `MajikHash` with an explicit algorithm identifier and domain-separated canonical bytes. See the normative [MJKTIX specification](../MJKTIX_SPEC.md), §§5.1, 7.8, and 9.5–9.6.
