# Phase 2 — MJKTIX V1 Schema and Deterministic CBOR

**Status:** V1 wire-contract PR #6, deterministic-CBOR PR #7, MajikKey fingerprint binding PR #8, V1 wire mapper/strict dispatcher PR #9, and JSON normalization/initial conformance PR #10 are merged. PR #11 adds fixed SHA3-512 payload-digest vectors across all built-in profiles and the principal policy/optional-field variants. Cross-runtime deterministic-byte parity and maintainer validation remain Phase 2 exit gates.  
**Baseline:** Phase 1 merged in PR #5. The maintainer confirmed clean install, typecheck, build, and test suites pass.  
**Goal:** freeze one interoperable V1 logical payload and binary representation, then establish a reproducible conformance baseline before advancing to cryptographic issuance.

## 1. Scope

Phase 2 owns the immutable V1 document boundary:

- Exact outer document, payload, proof-reference, and profile-data wire schemas.
- Independent protocol, container, payload-schema, and profile versions.
- Deterministic-CBOR restrictions, fixed map keys, bytewise lexicographic encoded-key ordering, UUID/hash/timestamp mapping.
- Canonical signed-payload transcript and ticket digest domains.
- Hard parser ceilings, strict version dispatch, and malformed-input rejection.
- JSON normalization through the same typed model and canonical payload builder, with exact built-in profile-claim schemas and timestamp parity.
- Golden vectors and conformance tests for encoding, parsing, and round-trips.
- Typed, display-only EventMetadata in the existing outer metadata area, including portable price/image encoding and strict size limits.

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

1. **Wire-contract freeze (PR #6):** merged; the normative V1 schema, fixed map keys, canonical transcripts, UUID/hash/timestamp mapping, proof boundary, and parser limits are specified.
2. **Deterministic-CBOR core (PR #7):** merged; the restricted encoder/decoder enforces shortest forms, one-item parsing, duplicate-key rejection, RFC 8949 core deterministic key order, and hard limits.
3. **V1 wire mapper and protocol handler (PR #9):** merged. Maps validated domain values to/from the frozen schema, binds ticket signer IDs and manifest key IDs to MajikKey fingerprints, delegates Majik Signature artifacts to public V2 CBOR parsers, and adds byte-level `(format, protocolVersion, containerVersion)` dispatch without fallback. Set-like algorithm and extension arrays are normalized on write and checked on read.
4. **JSON normalization and initial conformance corpus (PR #10):** adds JSON object/text input and inspection output through the shared typed model and canonical payload builder; strict duplicate-member detection for JSON text; exact built-in profile claims and profile-specific V1 timestamp parity; an exact payload/digest golden vector; and adversarial JSON/CBOR boundary tests.
5. **Profile/policy golden-vector matrix (PR #11):** adds fixed SHA3-512 payload-digest vectors for all six built-in profiles; single, limited, and unlimited usage; bearer and both bound-holder acceptance modes; none, explicit, all-of, and threshold staff policies; algorithm ordering; nested extension values and extension ordering; transferable policy; explicit not-before; and authority-context/supersession references.
6. **Typed EventMetadata (planned, before V1 conformance freeze):** add an optional generic eventMetadata property to the TypeScript draft/document model and JSON representation. Preserve the existing outer CBOR metadata map by reserving its eventMetadata member; keep general display metadata available alongside it. Normalize MajikMoney prices to exact minor-unit strings and image bytes to CBOR byte strings (Base64 in JSON). Keep all display metadata outside the canonical payload and document digest. Core parsing, verification, and serialization must not fetch remote metadata.

PRs may be consolidated where that produces a coherent review, but implementation must not alter schema decisions implicitly.

## 4. Phase 2 exit criteria

- Every V1 map key, field type, default, omission rule, algorithm identifier, timestamp, and UUID mapping is unambiguous.
- Canonical encoding is byte-for-byte deterministic across supported runtimes.
- Malformed, non-canonical, duplicate-key, oversized, unknown-version, and trailing-data inputs are rejected before cryptographic verification.
- V1 parsing and serialization preserve ticket IDs, payload digests, opaque proof bytes, and canonical bytes.
- Golden vectors cover every built-in profile, usage mode, holder mode, signer-policy form, extension behavior, and optional reference. PR #11 supplies fixed SHA3-512 payload-digest oracles for these combinations; the original event-entry vector also retains its exact canonical CBOR payload bytes.
- JSON normalization and CBOR parsing converge on the same validated domain model and canonical payload bytes.
- EventMetadata and general display metadata round-trip through CBOR/JSON, have explicit bounds, and remain excluded from both payload and document digest calculations.
- Replacing EventMetadata preserves the existing ticket proofs and both digest values; metadata refresh is an opt-in application operation with local-data fallback.
- Maintainer-run clean install, typecheck, build, and tests pass. CI is not introduced by this phase.

## 5. Deferred work

- Majik Key signing orchestration, proof collection, signature expiry, envelope policy construction, and finalization-attestation transcript: Phase 3.
- Trust-anchor provisioning, cryptographic signature verification, holder proof-of-possession, authority-context evaluation, and eligibility: Phase 4.
- Redemption receipts, durable stores, concurrency, quotas, and synchronization: Phase 5.
- Authority manifests, key transitions, signer-roster record format, revocation/cancellation, and freshness distribution: Phase 6.
- QR/NFC transport, operational CLI commands, fuzz infrastructure, and release hardening: Phase 7.
- Remote metadata fetching, caching, origin allowlists, and refresh UX belong to an opt-in application adapter; the core SDK remains network-free.
- Media-type registration and stable public interoperability commitments: Phase 8.
