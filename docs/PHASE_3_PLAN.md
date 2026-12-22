# Phase 3 — Ticket Authority and Multi-Party Issuance

**Status:** In progress. PR #18 adds the MajikKey-backed signing provider, and PR #19 adds the immutable V1 issuance snapshot plus purpose-bound authority/issuer signing transcripts. The issuance coordinator, authenticated roster resolution, multi-signature envelope construction, proof collection, and finalization remain open.

## 1. Goal and boundaries

Phase 3 turns the Phase 1 signer ports into a real issuance path. Every finalized V1 ticket must have a ticket-authority signature and a distinct issuer signature, plus any staff or holder signatures required by the frozen ticket policy. The exact signer identities, purposes, and algorithm sets are fixed before signature collection begins.

The authority and signer provider adapters are key-operation boundaries, not trust resolvers. Returning a public key or a cryptographically valid signature does not independently establish that the account is the authorized authority, issuer, staff member, or holder. Authenticated roster/manifest resolution and verification policy remain explicit requirements.

## 2. Implemented adapter contract (PR #18)

`MajikKeySigningProvider` implements both `SignerProvider` and `TicketAuthorityProvider`.

- Each configured signer binds one application `SignerId`, one authority-manifest `AuthorityKeyId`, a role, and a `MajikKey` account. A single MajikKey fingerprint cannot be aliased under multiple signer IDs within a provider, and an authority signer maps to only one authority ID.
- Optional algorithm restrictions can narrow the account's signature-purpose keys. Without an explicit list, capabilities are the intersection of signature-purpose keys in Majik Key and algorithms registered by Majik Signature.
- Authority IDs map only to configured signers whose role is `authority`.
- `resolveSigner()` and `resolveAuthority()` return public identity metadata. The authority descriptor returns a detached X25519 public key; neither method returns private material.
- Issuer, staff, and holder statements use `sign()`. Ticket-authority and finalization-attestation statements use `signAuthority()`.
- A purpose/role mismatch, wrong manifest key ID, locked account, unsupported algorithm, or request outside the configured algorithm set fails closed.
- Signing calls the Majik Signature V2 API with the caller's exact algorithm set and `hash:sha3-512`. No fallback algorithm is silently added.
- The V2 record's signed `contentType` carries an application purpose marker (`application/vnd.majikah.mjktix; purpose=...`). This marker is not an IANA registration and is not a substitute for policy-based signer authorization.
- Signature evidence is returned as an opaque Majik Signature V2 artifact. The provider does not build an envelope, collect the complete signer set, seal, or finalize a ticket.

Majik Key must already be unlocked for a signing operation. The adapter does not unlock or lock an account implicitly. Private-key access and temporary secret-buffer handling remain inside the Majik Signature SDK; MajikTicket does not call raw private-key getters.

## 2.1 Issuance snapshot and signing transcript (PR #19)\n\n`MajikTicketIssuanceSnapshotFactory` converts a validated draft into an immutable V1 issuance snapshot before any proof is collected. It captures `issuedAt` from an injected `ClockProvider`; the draft's authoring `createdAt` is not substituted for the V1 issue timestamp. The factory uses the existing V1 canonical payload builder once, then calculates the SHA3-512 `MajikHash` from those exact bytes. Display metadata remains detached and outside the signed payload.\n\nThe snapshot creates a versioned, domain-separated deterministic-CBOR `MJKTIX-SIGNATURE-TRANSCRIPT` for the mandatory `ticket-authority` and `ticket-issuer` purposes. Each transcript commits to the same canonical payload digest and binds its purpose, role, signer ID, key ID, and exact required algorithm set. `toSignatureRequest()` returns a defensive payload copy for the existing signer-provider port.\n\nThis first transcript builder intentionally does not produce staff, holder, or finalization-attestation transcripts. Staff resolution requires an authenticated roster; holder acceptance and finalization use later policy/envelope stages. The snapshot is not itself a proof bundle, finalized ticket, or trust decision.\n\n## 3. Implementation sequence

1. **Majik Key signing provider (PR #18):** bind signer/authority IDs to MajikKey accounts, expose public descriptors, enforce role/key/algorithm boundaries, and produce purpose-marked Majik Signature V2 records.
2. **Issuance snapshot and signing transcript (PR #19):** capture the V1 `issuedAt` timestamp at issuance time, freeze one canonical payload and its SHA3-512 digest, and construct deterministic-CBOR authority/issuer transcripts that bind purpose, role, signer ID, key ID, and the exact selected algorithm set to that digest.
3. **Envelope policy and proof collection:** construct the Majik Signature V2 envelope policy before the first signature, require its issuer policy commitment, and add exact authority/issuer/staff signer records without role substitution or algorithm fallback.
4. **Staff and holder requirements:** enforce explicit, all-of, and threshold staff modes, unique signer identities, and optional/required holder acceptance.
5. **Finalization:** revalidate the complete proof set, seal the envelope, and create the separate authority-signed finalization attestation over the exact sealed envelope and ticket context.
6. **Adversarial tests:** cover missing/duplicate signers, signer-purpose substitution, algorithm omission/downgrade, locked or rotated keys, partial proof bundles, invalid seals, and malformed finalization attestations.

PRs may split or combine adjacent steps where that yields a coherent review, but a finalized ticket must never be emitted before the complete policy-required proof set is present and validated.

## 4. Security invariants

- Authority and issuer are distinct signer identities in V1.
- A single signer cannot satisfy multiple required signer slots. The provider rejects duplicate MajikKey fingerprints registered under different signer IDs.
- The exact required algorithm set is selected by policy and is preserved by every signature record. The initial issuance snapshot freezes that set before collection and includes it in both mandatory signer transcripts.
- A signature's purpose is bound to the exact canonical ticket payload and checked against the signer role and authenticated policy. PR #19 implements this transcript binding for the mandatory authority and issuer roles; staff, holder, and attestation paths remain subsequent work.
- The ticket's business expiry and a signature record's `validUntil` remain separate values.
- Envelope sealing is an integrity check, not a cryptographic signer-authentication substitute.
- A valid Majik Signature record does not independently establish trust in the signer identity or authority roster.
- A pending or incomplete proof collection remains pending; it is never serialized as a finalized V1 ticket.

## 5. Deferred phases

- Independently trusted authority manifests, signer-roster authentication, key transitions, and revocation: Phase 6.
- Cryptographic trust resolution, authenticity verification, holder proof-of-possession, and ticket eligibility: Phase 4.
- Durable redemption and concurrency: Phase 5.
