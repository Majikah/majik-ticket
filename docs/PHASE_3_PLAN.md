# Phase 3 — Ticket Authority and Multi-Party Issuance

**Status:** The V1 issuance path is implemented through `MajikTicketIssuanceCoordinator` (PR #20), building on the Majik Key signing provider (PR #18) and immutable issuance snapshot/transcripts (PR #19). The coordinator creates opaque pending issuance handles, collects policy-required staff and holder proofs, revalidates current authorization, verifies Majik Signature V2 records, seals the envelope, and produces a separate authority finalization attestation. Consumer-side authenticity verification and the concrete authority trust/key lifecycle remain separate phases.

## 1. Goal and boundaries

Phase 3 provides a complete V1 issuance boundary. A ticket is not finalized until it has distinct authority and issuer signatures plus all explicit, all-of, threshold, and required holder proofs selected by the frozen policy. Every role-specific signature is bound to one canonical payload and exact algorithm set. The final envelope is sealed by the issuer, then independently attested by the authority.

The issuance service depends only on narrow injected ports. It does not import MajikEvent. An application integration such as MajikEvent may provide `TicketAuthorityProvider`, `AuthorityContextResolver`, `AuthoritySignerRosterResolver`, `HolderSignerResolver`, `SignerProvider`, and `TrustResolver` implementations.

An `AuthoritySignerRosterResolver` that returns `status: "authenticated"` is making a security assertion: it must have verified the roster signature and applicable key-transition chain against an authority trust anchor provisioned independently of the ticket. MajikTicket checks authority ID, version, canonical digest, validity interval, signer descriptors, and consistency with the independent `TrustResolver` and signing provider. It does not implement the application's root trust store, signed-manifest verifier, revocation service, or key-transition system.

## 2. Implemented components

### 2.1 Majik Key signing provider (PR #18, extended by PR #20)

`MajikKeySigningProvider` implements `SignerProvider`, `TicketAuthorityProvider`, and `HolderSignerResolver`.

- Each configured signer binds one application `SignerId`, one authority-manifest `AuthorityKeyId`, a role, and a `MajikKey` handle.
- A single MajikKey fingerprint cannot be aliased under multiple signer IDs. An authority signer maps to only one authority ID.
- Optional algorithms narrow each account's signature-purpose keys. The provider returns detached public verification-key descriptors for every declared capability.
- Optional principal, holder reference, activation/retirement interval, and scope metadata are returned as public signer-descriptor data.
- The authority descriptor returns a detached X25519 public key; no private material is returned.
- `sign()` handles issuer, staff, and holder purposes. `signAuthority()` handles ticket-authority and finalization-attestation purposes.
- Signing uses Majik Signature V2 with the exact requested algorithm set, SHA3-512, purpose marker, timestamp, optional issuer policy hash, and signature validity bound.
- The signed content type is an application-level purpose marker, not an IANA registration or trust assertion.

Majik Key must already be unlocked. MajikTicket does not access raw private-key getters or implicitly unlock/lock accounts.

### 2.2 Immutable issuance snapshot and transcripts (PRs #19–#20)

`MajikTicketIssuanceSnapshotFactory` captures `issuedAt` using the injected clock, freezes the canonical V1 payload bytes once, and computes one SHA3-512 `MajikHash`. Draft `createdAt` is not reused as `issuedAt`; display metadata remains detached from signed claims.

The snapshot creates deterministic-CBOR, versioned, domain-separated transcripts over the same canonical payload digest for:
- `ticket-authority` / `authority`;
- `ticket-issuer` / `issuer`;
- `staff-cosign` / `staff`; and
- `holder-acceptance` / `holder`.

Each transcript commits to ticket ID, payload digest, purpose, role, signer ID, key ID, and the exact policy algorithm set. The finalization attestation uses a separate transcript over the sealed-envelope context.

### 2.3 Authenticated signer roster and independent trust (PR #20)

`AuthoritySignerRosterResolver.resolveRoster(authorityId, expected)` returns an explicit `authenticated`, `missing`, `stale`, or `invalid` result. Only `authenticated` may proceed.

MajikTicket validates roster bounds and signer descriptors, recomputes `createAuthoritySignerRosterDigest()` over normalized, deterministically ordered public signer descriptors, verification keys, scopes, key activation/retirement fields, and staff groups. It rejects authority/version/digest mismatches, invalid time bounds, expired roster coverage, duplicate signer/key/fingerprint identities, malformed public keys, and unsupported signature algorithms.

The coordinator independently calls `TrustResolver.resolveAuthority()` and requires the trusted authority descriptor to match the configured `TicketAuthorityProvider` descriptor. It resolves each selected authority, issuer, and staff signer through both the authenticated roster and `TrustResolver`, and requires the signing provider to return the same public identity. The authority signer must be bound to the ticket's `AuthorityId`; the issuer signer must be bound to its `IssuerId`.

This is a resolver boundary, not an embedded trust store. MajikTicket does not assume a public key copied into a ticket or roster is trusted. Manifest signature verification, root-key provisioning, revocation, authenticated key transitions, delegation, compromise, and retirement remain host-integration / Phase 6 responsibilities.

### 2.4 Issuance, proof collection, and threshold semantics (PR #20)

`MajikTicketIssuanceCoordinator` implements `TicketIssuerPort`.

1. `issue(draft)` creates the immutable V1 issuance snapshot and resolves the independently trusted authority, authenticated signer roster, issuer, staff candidates, and optional/required bound holder.
2. It builds the Majik Signature V2 envelope policy before signing. The allowlist is fixed from the authorized signer descriptors and the issuer policy mode fixes the exact algorithm set. The issuer signs first with the V2 policy hash.
3. The authority signs the same canonical ticket payload as a distinct mandatory signer.
4. The method returns an opaque `PendingTicket` handle containing progress information. It is not a finalized ticket and cannot be reconstructed by copying its public fields.
5. `collectSignature(pending, signerId)` accepts only a resolved staff or bound-holder signer. Each signer ID may contribute at most one proof. A successful collection returns a new pending handle and consumes the previous handle.
6. Explicit staff policy requires every named signer; all-of requires every staff member in the authenticated group; threshold policy accepts any K distinct eligible signers from the authenticated N-member group. The coordinator does not preselect the first K.
7. Bound-holder acceptance is collected only for `mode: "bound"`; it may be optional or required. Bearer mode has no holder-acceptance proof.

The public `PendingTicket` value is progress information only. The coordinator keeps authoritative one-use issuance state in a private `WeakMap`; callers cannot manufacture a valid pending handle by constructing an object that looks similar.

### 2.5 Revalidation, envelope sealing, and authority attestation (PR #20)

Before finalization, the coordinator:
- checks mandatory and policy-required authority, issuer, staff, and holder proofs;
- re-resolves the authenticated roster and trusted authority/signer descriptors and rejects changes from the original issuance context;
- re-verifies every V2 record against its exact purpose transcript, signer public keys, timestamp, validity bound, and exact algorithm set;
- verifies the Majik Signature envelope policy commitment;
- seals the envelope with the authorized issuer signer and verifies the seal;
- calculates a SHA3-512 MajikHash over the exact sealed-envelope CBOR;
- creates a separate domain-separated attestation payload binding ticket ID, canonical payload digest, exact envelope and seal digests, authority, issuer, roster version/digest, exact algorithm set, signer proof references, expiry, seal timestamp, and sealing identity; and
- signs and verifies that attestation with the mandatory authority signer.

Every signature and the finalization attestation use `validUntil === ticket.expiresAt`. The V1 serializer and parser also reject mismatched purpose markers and signature-expiration values. Envelope sealing provides integrity, not signer authenticity by itself. The separate authority attestation binds the authority to the exact sealed result.

A successfully created `FinalizedTicket` is immutable but remains `trustState: "unverified"` until Phase 4 consumer verification evaluates the document under independently provisioned trust and eligibility context.

## 3. Security invariants

- Authority and issuer are distinct identities; both mandatory proof records must exist.
- A single signer ID, authority key ID, or MajikKey fingerprint cannot satisfy multiple roles.
- Every collected signer has an authority-rostered role, independently trusted descriptor, matching provider descriptor, and public verification keys for the exact selected algorithms.
- Authority, issuer, staff, and holder records use separate domain-separated purpose transcripts over the frozen payload.
- The issuer's Majik Signature V2 policy hash binds the allowlisted signer set and exact required algorithm set. Partial hybrid records, unsupported algorithms, and weaker fallback are rejected.
- Explicit and all-of policies require every selected staff identity. Threshold policy accepts any K-of-N eligible staff identities, without duplicates.
- A bound holder must match the declared holder reference and fingerprint. Required acceptance blocks finalization when absent; optional acceptance does not.
- Finalization revalidates roster/trust state and cryptographically verifies every record before sealing.
- The envelope seal is issuer-created and verified; the finalization attestation is separate and authority-signed.
- All signatures remain valid through the exact ticket business expiry under the frozen V1 rule.
- No embedded public key establishes its own trust; issuance requires an external trust resolver.
- Pending proof collection is never represented as a finalized ticket.

## 4. Extension versioning

`TicketExtension.version` defaults to V1. To preserve existing V1 payload bytes, implicit or explicit version 1 retains the original four-field extension map. Extension versions greater than 1 use an explicit version field and separate value field. Entries remain bounded, public, namespace/name unique, and sorted by UTF-8 namespace/name order. Unknown critical extension/profile versions fail closed when the selected implementation does not support them.

## 5. Deferred work and boundaries

- Concrete authority trust-anchor provisioning, signed-roster verification, key transition, delegation, retirement, compromise, and revocation procedures: host integration / Phase 6.
- Consumer-side authority/signer authenticity, finalization-attestation binding, holder proof-of-possession, time eligibility, status freshness, authority-context resolution, and caller eligibility are implemented by the Phase 4 verification service in the current review PR.
- Durable redemption state, atomic quotas, offline replay coordination, and multi-device concurrency: Phase 5.
- Operational CLI issuance flows and application-specific workflow orchestration remain separate work.

The Phase 3 coordinator completes the issuance boundary; it does not declare a ticket consumer-verified, establish real-world identity, or provide global redemption state.
