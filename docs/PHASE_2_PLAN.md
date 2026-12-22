# Phase 2 — MJKTIX V1 Schema and Deterministic CBOR

**Status:** The V1 implementation candidate and maintainer validation are delivered for the currently declared Node.js `>=22.12.0` target. PRs #6–#11 and #14–#17 deliver the V1 codec, profile/policy digest matrix, typed display metadata, immutable replacement, and portable fixed-byte CBOR vectors. The maintainer confirmed clean install, typecheck, build, and the full Vitest suite pass on 2026-12-22. Remaining release/security checklist gates (including secret-field exclusion) stay open; additional runtime targets are not declared or claimed.  
**Baseline:** Phase 1 merged in PR #5. The maintainer confirmed clean install, typecheck, build, and test suites pass.  
**Goal:** freeze one interoperable V1 logical payload and binary representation, then establish a reproducible conformance baseline before advancing to cryptographic issuance.

## 1. Scope

Phase 2 owns the fixed V1 container and immutable authenticated-payload boundary, including the separately mutable/replaceable unsigned display-metadata projection:

- Exact outer document, payload, proof-reference, and profile-data wire schemas.
- Independent protocol, container, payload-schema, and profile versions.
- Deterministic-CBOR restrictions, fixed map keys, bytewise lexicographic encoded-key ordering, UUID/hash/timestamp mapping.
- Canonical signed-payload transcript and ticket digest domains.
- Hard parser ceilings, strict version dispatch, and malformed-input rejection.
- JSON normalization through the same typed model and canonical payload builder, with exact built-in profile-claim schemas and timestamp parity.
- Golden vectors and conformance tests for encoding, parsing, and round-trips.
- Typed, generic display-metadata contracts and their bounded JSON/CBOR representation, kept outside every signed transcript.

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

## 3. Display metadata contract

The outer V1 `metadata` field is outside `payload`, and both V1 digest scopes exclude it. Typed generic metadata and the built-in EventMetadata projection are implemented (PR #14); runtime validation and JSON/CBOR serialization are implemented (PR #15); immutable replacement, byte-buffer isolation, and digest/proof invariance are implemented (PR #16). See [Display Metadata and EventMetadata](DISPLAY_METADATA_PLAN.md) for the public contract, serialization rules, image limits, and the still-open Phase 6/7 refresh trust model.

The implemented metadata model includes generic `TicketMetadata<TCustom>` / `EventMetadata<TCustom>`, required event `name` and `startsAt`, optional venue, price, image, color, public website, display reference, and a non-authoritative refresh-source URL. `@thezelijah/majik-money` supplies the price value and its exact minor-unit JSON representation. Embedded image bytes remain subject to the existing V1 outer-metadata and document ceilings; larger assets use a URL rather than silently increasing protocol limits.

Metadata-only replacement must create a new immutable document snapshot, preserve the exact authenticated payload and proof bundle, and leave canonical payload bytes and both V1 digest values unchanged. No parse, verification, or redemption operation may perform a network fetch. The optional refresh operation is planned separately and may use a URL only after independent authority/trust configuration approves that origin.


## 4. Implementation sequence

1. **Wire-contract freeze (PR #6):** merged; the normative V1 schema, fixed map keys, canonical transcripts, UUID/hash/timestamp mapping, proof boundary, and parser limits are specified.
2. **Deterministic-CBOR core (PR #7):** merged; the restricted encoder/decoder enforces shortest forms, one-item parsing, duplicate-key rejection, RFC 8949 core deterministic key order, and hard limits.
3. **V1 wire mapper and protocol handler (PR #9):** merged. Maps validated domain values to/from the frozen schema, binds ticket signer IDs and manifest key IDs to MajikKey fingerprints, delegates Majik Signature artifacts to public V2 CBOR parsers, and adds byte-level `(format, protocolVersion, containerVersion)` dispatch without fallback. Set-like algorithm and extension arrays are normalized on write and checked on read.
4. **JSON normalization and initial conformance corpus (PR #10):** adds JSON object/text input and inspection output through the shared typed model and canonical payload builder; strict duplicate-member detection for JSON text; exact built-in profile claims and profile-specific V1 timestamp parity; an exact payload/digest golden vector; and adversarial JSON/CBOR boundary tests.
5. **Profile/policy golden-vector matrix (PR #11):** adds fixed SHA3-512 payload-digest vectors for all six built-in profiles; single, limited, and unlimited usage; bearer and both bound-holder acceptance modes; none, explicit, all-of, and threshold staff policies; algorithm ordering; nested extension values and extension ordering; transferable policy; explicit not-before; and authority-context/supersession references.

6. **Typed display metadata (PRs #14–#16):** define generic ticket/event metadata; preserve the unsigned outer-document boundary; serialize MajikMoney without floating-point conversion; support bounded image data; and add immutable metadata replacement, buffer-isolation, and digest/proof-invariance tests. The existing V1 metadata/document limits remain unchanged.
7. **Portable deterministic-CBOR byte vectors (PR #17):** add fixed expected-byte vectors for integer argument-width boundaries, UTF-8 text, mixed integer/text map keys, and nested values. These are runtime-neutral fixtures; they do not establish support for or successful execution on an additional JavaScript runtime.

PRs may be consolidated where that produces a coherent review, but implementation must not alter schema decisions implicitly.

## 5. Phase 2 exit criteria

- Every V1 map key, field type, default, omission rule, algorithm identifier, timestamp, and UUID mapping is unambiguous.
- Canonical encoding matches the fixed-byte conformance corpus on each declared runtime. The currently declared Node.js `>=22.12.0` target passed maintainer validation; additional runtime targets remain unclaimed.
- Malformed, non-canonical, duplicate-key, oversized, unknown-version, and trailing-data inputs are rejected before cryptographic verification.
- V1 parsing and serialization preserve ticket IDs, payload digests, opaque proof bytes, and canonical bytes.
- Golden vectors cover every built-in profile, usage mode, holder mode, signer-policy form, extension behavior, and optional reference. PR #11 supplies fixed SHA3-512 payload-digest oracles for these combinations; the original event-entry vector also retains its exact canonical CBOR payload bytes.
- Runtime-neutral fixed-byte CBOR vectors cover signed/unsigned integer width boundaries, UTF-8 strings, mixed-key deterministic map order, and nested values.
- JSON normalization and CBOR parsing converge on the same validated domain model and canonical payload bytes.
- Typed metadata round-trips through JSON/CBOR within V1 limits; changing metadata alone leaves the canonical payload, payload digest, document digest, and proof material unchanged.
- The package currently declares Node.js `>=22.12.0`, and the Vitest harness runs in Node. Additional runtime support must be explicitly declared and run against the same fixed-byte corpus before that runtime is claimed.
- [x] Maintainer-run clean install, typecheck, build, and full Vitest suite pass on Node.js `>=22.12.0` (confirmed 2026-12-22 after PR #17). CI is not introduced by this phase.

## 6. Deferred work

- Majik Key signing orchestration, proof collection, signature expiry, envelope policy construction, and finalization-attestation transcript: Phase 3.
- Trust-anchor provisioning, cryptographic signature verification, holder proof-of-possession, authority-context evaluation, and eligibility: Phase 4.
- Redemption receipts, durable stores, concurrency, quotas, and synchronization: Phase 5.
- Authority manifests, key transitions, signer-roster record format, revocation/cancellation, freshness distribution, and trusted metadata-refresh origin binding: Phase 6.
- An opt-in metadata refresh provider with network safeguards and local-cache fallback: Phase 7.
- QR/NFC transport, operational CLI commands, fuzz infrastructure, and release hardening: Phase 7.
- Media-type registration and stable public interoperability commitments: Phase 8.
