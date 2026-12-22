# Phase 2 — MJKTIX V1 Schema and Deterministic CBOR

**Status:** V1 wire-contract candidate is in PR #6. The deterministic-CBOR core implementation is in stacked PR #7 and awaits maintainer validation.  
**Baseline:** Phase 1 merged in PR #5. The maintainer confirmed clean install, typecheck, build, and test suites pass.  
**Goal:** freeze one interoperable V1 logical payload and binary representation before implementing the encoder, decoder, and V1 protocol handler.

## 1. Scope

Phase 2 owns the immutable V1 document boundary:

- Exact outer document, payload, proof-reference, and profile-data wire schemas.
- Independent protocol, container, payload-schema, and profile versions.
- Deterministic-CBOR restrictions, fixed map keys, bytewise lexicographic encoded-key ordering, UUID/hash/timestamp mapping.
- Canonical signed-payload transcript and ticket digest domains.
- Hard parser ceilings, strict version dispatch, and malformed-input rejection.
- JSON normalization through the same typed model and canonical payload builder.
- Golden vectors and conformance tests for encoding, parsing, and round-trips.

Cryptographic issuance, proof collection, signature verification, authority manifest verification, revocation, persistent redemption, and operational CLI workflows remain outside Phase 2. No CI/workflow files are added.

## 2. Domain-model alignment

The Phase 1 model is a domain/API contract, not a frozen wire DTO. The codec and mapper must align it to `MJKTIX_SPEC.md` explicitly:

- Keep draft `createdAt` distinct from ticket `validity.issuedAt`.
- Preserve `authorityId` and `issuerId` as separate principals.
- Keep `MajikKeyFingerprint` (Base64 SHA-256 X25519 account fingerprint) distinct from `MajikHash`; each signer proof reference binds application signer ID, manifest key ID, and the exact Majik Signature V2 record fingerprint.
- Carry signer IDs, authority/issuer key IDs, roster reference, staff policy, and exact algorithms through `signingPolicy`.
- Keep recipient acceptance within the discriminated `holderPolicy`; do not create a competing field.
- Do not synthesize an authority fingerprint, public key, signer role, or trust assertion from an unrelated field.
- Derive `envelopeSeal` and holder-acceptance projections from the Majik Signature V2 envelope; do not serialize duplicate copies of data already inside it.
- Require complete proof material when writing a finalized `.mjktix` document. Unsigned drafts remain authoring values, not finalized binary ticket files.

Any public TypeScript model changes must be explicit, validated, tested, and documented in their implementation diff.

## 3. Implementation sequence

1. **Wire-contract freeze (this PR):** update the normative specification, phase plan, roadmap, and project status. Documentation only.
2. **Deterministic-CBOR core (PR #7):** implement the restricted encoder/decoder with duplicate-key detection, shortest-form checks, single-item parsing, canonical map ordering, hard limits, and focused unit tests. Await maintainer-run typecheck, build, and test validation.
3. **V1 wire mapper and protocol handler:** map validated domain values to/from the frozen schema, delegate Majik Signature artifacts to its public V2 parsers, add byte-level version detection, and connect `MajikTicket.parse()` / `serialize()` without fallback.
4. **JSON normalization and conformance corpus:** add JSON object/text input and inspection output through the shared typed model and canonical payload builder; add golden vectors and a malformed-input corpus.

PRs may be consolidated where that produces a coherent review, but implementation must not alter schema decisions implicitly.

## 4. Phase 2 exit criteria

- Every V1 map key, field type, default, omission rule, algorithm identifier, timestamp, and UUID mapping is unambiguous.
- Canonical encoding is byte-for-byte deterministic across supported runtimes.
- Malformed, non-canonical, duplicate-key, oversized, unknown-version, and trailing-data inputs are rejected before cryptographic verification.
- V1 parsing and serialization preserve ticket IDs, payload digests, opaque proof bytes, and canonical bytes.
- Golden vectors cover every built-in profile, usage mode, holder mode, signer-policy form, extension behavior, and optional reference.
- JSON normalization and CBOR parsing converge on the same validated domain model and canonical payload bytes.
- Maintainer-run clean install, typecheck, build, and tests pass. CI is not introduced by this phase.

## 5. Deferred work

- Majik Key signing orchestration, proof collection, signature expiry, envelope policy construction, and finalization-attestation transcript: Phase 3.
- Trust-anchor provisioning, cryptographic signature verification, holder proof-of-possession, authority-context evaluation, and eligibility: Phase 4.
- Redemption receipts, durable stores, concurrency, quotas, and synchronization: Phase 5.
- Authority manifests, key transitions, signer-roster record format, revocation/cancellation, and freshness distribution: Phase 6.
- QR/NFC transport, operational CLI commands, fuzz infrastructure, and release hardening: Phase 7.
- Media-type registration and stable public interoperability commitments: Phase 8.
