# Identity, Identifiers, and Crypto-Agile Hashing

**Status:** Approved Phase 0 design decision baseline. These semantics guide the Phase 1 API and Phase 2 wire-format work; they do not claim that the runtime implementation or MJKTIX V1 wire format is complete.

This document distinguishes UUID identifiers from cryptographic digests. Both `eventId` and `ticketId` use UUIDv4. Digest-valued fields reuse Majik Signature's `MajikHash` abstraction; MajikTicket does not define a parallel digest format.

## 1. Decisions at a glance

| Value | What it identifies | Required representation / construction |
|---|---|---|
| `eventId` | One event occurrence | UUIDv4 generated with a cryptographically secure random source when the event is created. It is independent of the event's signing key. |
| `authorityId` | The organization or scoped principal authorizing tickets | Stable opaque authority identifier. It is distinct from every event ID and key ID. |
| `authorityKeyId` | A particular key entry in an authority manifest | Stable key identifier scoped by the authority's key-management rules. |
| `authorityKeyFingerprint` | The exact public key represented by a key descriptor | A `MajikHash` digest of the canonical public-key descriptor. It changes when the key changes. |
| `ticketId` | One issued ticket instance | UUIDv4 generated with a cryptographically secure random source when the draft is created, before signing. |
| Payload, envelope, roster, policy, update, amendment, and document digests | Exact bytes or canonical records | The `MajikHash` value object with an explicit registered algorithm identifier. |

These values are not interchangeable. A UUID identifies an object; a fingerprint identifies public key material; a content digest commits to exact bytes. None of those alone establishes trust or authorization.

## 2. UUIDv4 identifier format

### 2.1 Shared UUIDv4 requirements

Both `EventId` and `TicketId` MUST use UUID version 4 as defined by RFC 9562. Generate each value from a cryptographically secure random number generator. UUIDv4 reserves the version and variant bits, leaving 122 random bits.

The domain model should use distinct branded types even though both values share the same wire representation:

```ts
type EventId = string & { readonly __brand: "EventId" };
type TicketId = string & { readonly __brand: "TicketId" };
```

The exact TypeScript branding and UUID validation utility are Phase 1 API decisions. A parser MUST validate the UUID structure, version 4 bits, and RFC variant; it MUST reject malformed values and other UUID versions unless a future protocol version explicitly permits them.

**JSON and CLI representation:** canonical lowercase UUID text in the 8-4-4-4-12 form, for example `xxxxxxxx-xxxx-4xxx-yxxx-xxxxxxxxxxxx` where `y` is an RFC variant nibble. No braces, URN prefix, or uppercase alternative is used in normalized output.

**CBOR representation:** a native 16-byte byte string containing the UUID's 16 octets in RFC/network byte order. It is not a 36-character CBOR text string in the normative V1 binary representation. JSON-to-CBOR and CBOR-to-JSON conversion must preserve the exact UUID value.

UUIDv4 has 122 random bits, not 128 fully random bits. With a correct CSPRNG, accidental collisions are negligibly likely for normal event and ticket volumes, but uniqueness is not a mathematical guarantee. Applications should detect duplicate IDs within their own event / ticket databases and handle conflicts rather than overwrite records.

### 2.2 Event identity

An event receives one UUIDv4 `eventId` when the event identity is created. The ID is stable for the lifetime of that event occurrence, including ordinary postponements, reschedules, venue changes, and operational signing-key rotations. A genuinely separate event occurrence receives a new UUIDv4.

The event ID is independent of the event authority key, its public-key fingerprint, the organizer's `authorityId`, its roster, and its schedule. Do not derive it from a MajikKey fingerprint, a public-key digest, a manifest digest, or mutable event metadata.

MajikEvent is responsible for generating and retaining the event ID. Ticket verifiers establish the ID's association with an event authority through independently provisioned trust and authenticated event-authority context. A ticket or update record cannot establish that association merely by declaring an event ID.

Key rotation does not change `eventId`. New and historical authority keys retain their own key IDs and `MajikHash` fingerprints; their authorization and transition chain are authenticated by the authority trust model. Recovery from a compromised event authority remains an explicit trust / continuity procedure and must not silently replace the event ID.

### 2.3 Authority identity remains separate

`authorityId` identifies the organization or scoped principal responsible for the entitlement. One authority may own or administer many events. Therefore, `authorityId` MUST NOT be substituted for `eventId`.

Keep these fields distinct:

- `authorityId`: the authority principal.
- `eventId`: one event occurrence.
- `authorityKeyId`: a key identifier in the authority's authenticated key manifest.
- `authorityKeyFingerprint`: a `MajikHash` fingerprint of one exact public-key descriptor.

## 3. Ticket identity

### 3.1 Generate before signing

`ticketId` is a UUIDv4 generated from a cryptographically secure random number generator when the ticket draft is created, before any signer creates a signature.

The ticket ID is included in the canonical ticket payload and every purpose-specific statement that must bind to that ticket. It is immutable through signing, finalization, distribution, redemption, and audit. Parsing an existing ticket preserves its ID and MUST NOT generate a replacement.

Do not derive `ticketId` from a signature or signature envelope. The signature authenticates a payload that already contains `ticketId`; deriving the ID from that signature would create a circular dependency. It would also make identity depend on signer order, algorithm choice, signature encoding, and proof-bundle changes.

A replacement ticket receives a new UUIDv4 and an authenticated supersession relationship to its predecessor. A redemption receipt references the existing ticket ID; it does not change it.

### 3.2 No timestamp or counter substitution

Implementations MUST use a platform CSPRNG-backed UUIDv4 generator. Do not use timestamps, counters, Math.random-like non-cryptographic generators, or a digest of the ticket contents as substitutes. Tests may inject a deterministic UUID source, but production configuration must use a cryptographically secure provider.

## 4. MajikHash for digests and public-key fingerprints

### 4.1 Reuse Majik Signature's format

MajikTicket MUST reuse the public `MajikHash` abstraction and registered algorithm identifiers from Majik Signature. It must not create a second hash registry, custom digest envelope, or ad hoc string format.

Use the supported public package export from `@majikah/majik-signature`; do not couple the adapter to private source paths. Confirm the package version and available public API during Phase 1 before implementation.

A `MajikHash` records both the digest algorithm and digest bytes. Algorithm identity MUST never be inferred only from output length.

The shared representation is:

**JSON**
```json
{
  "alg": "hash:sha3-512",
  "hash": "lowercase-hex-digest"
}
```

**CBOR**
```text
{
  "alg": "hash:sha3-512",
  "hash": h'...'
}
```

In CBOR, `hash` is a native byte string rather than hexadecimal text. The exact map encoding is subject to the deterministic MJKTIX wire profile. Use `MajikHash.toJSON()` / `MajikHash.toCBOR()` and their validated constructors rather than manually rebuilding the representation.

The initial MJKTIX digest profile proposes `hash:sha3-512` for protocol digest fields and public-key fingerprints, subject to confirming that the targeted Majik Signature release exposes it through its public registry. Call the digest API with the explicit algorithm identifier; do not rely on an implicit default such as SHA-256. Future protocol versions or explicitly negotiated profiles may allow other registered algorithms. Each stored digest retains its own `alg` value, and verifiers enforce the protocol / policy allowlist.

UUID identifiers are not `MajikHash` values and do not carry a digest algorithm field.

### 4.2 Digest fields

Use `MajikHash` for digest-valued fields, including:

- `authorityKeyFingerprint` and other public-key fingerprints defined by MJKTIX.
- `signerRosterDigest` and authority / signer-policy digests.
- `ticketPayloadDigest`: the canonical signed payload bytes before signature collection.
- `signatureEnvelopeDigest`: the exact canonical Majik Signature envelope after its required seal is applied.
- `previousAmendmentDigest` and predecessor links in authority-context update chains.
- Base-ticket and supersession document digests, where a protocol record needs to bind exact prior content.
- `ticketDocumentDigest`: the complete finalized .mjktix byte sequence, for external references, receipts, indexes, or transport metadata.

Do not convert a digest to an untyped hexadecimal string in the domain model and discard its algorithm identifier. Human-readable hex is only a presentation form.

### 4.3 Distinct digest scopes

Each digest must state exactly what bytes it commits to:

- **Payload digest:** the deterministic canonical payload, excluding signatures and finalization metadata.
- **Envelope digest:** the sealed signature envelope, including the seal, but excluding the separate finalization attestation that authenticates it.
- **Amendment / update digest:** the versioned canonical record defined by that protocol, with any self-referential digest field excluded as specified.
- **Document digest:** the complete final serialized .mjktix bytes.

A document must not contain a digest of its own complete bytes as a field inside those same bytes. That would be self-referential. Store the complete document digest externally or in a separate authenticated record. Similarly, the finalization attestation is stored beside the envelope it authenticates, not inside the envelope digest's input.

### 4.4 Domain separation and canonical input

Every protocol digest must hash a domain-separated, canonical byte sequence. Use a distinct fixed label for each semantic purpose (for example, `MJKTIX:authority-key:v1`, `MJKTIX:ticket-payload:v1`, `MJKTIX:signature-envelope:v1`, and `MJKTIX:authority-update:v1`).

The exact prefix framing and canonical CBOR structures are Phase 2 decisions. Labels must be versioned, unambiguous, and included in conformance vectors. Never hash a plain `JSON.stringify()` result, locale-dependent text, or ambiguous field concatenation.

Hash algorithm agility does not mean a verifier accepts every registered algorithm automatically. The protocol version and authority policy define the accepted algorithm set. Unsupported, disallowed, or unknown critical identifiers fail closed. No downgrade retry or digest-algorithm inference is allowed.

## 5. Security properties and non-claims

- UUIDv4 values are random identifiers, not bearer secrets, authentication proofs, or authorization grants.
- A UUIDv4 generator must use a CSPRNG; predictable or weak randomness can make identifiers guessable and increase collision risk.
- A `MajikHash` fingerprint provides a compact collision-resistant reference, not proof that the associated public key belongs to a real-world person or organization.
- Hashing a classical public key with SHA3-512 does not turn the underlying key or signature scheme into a post-quantum key. Key-agreement and signature security are governed by their respective algorithms and trust model.
- A valid content digest detects a mismatch only when the expected digest is obtained from a trusted or authenticated source.
- Retain old algorithm identifiers and verification support for the intended archival period; do not rewrite historical digests just because a newer algorithm is added.

## 6. Phase gates and required tests

**Phase 1**
- Confirm the targeted Majik Signature package version, public `MajikHash` export, registry constants, constructors, and JSON / CBOR behavior.
- Define branded `EventId`, `TicketId`, `AuthorityId`, key IDs, and digest-bearing types.
- Define a CSPRNG-backed UUIDv4 provider and deterministic test injection.

**Phase 2**
- Freeze UUID validation and CBOR byte-order / mapping rules.
- Freeze digest domain-separation labels, prefix framing, digest scopes, and CBOR mappings.
- Publish golden vectors for UUID encoding, key fingerprints, payload digest, envelope digest, and update-chain predecessor digest.
- Verify that digest algorithm identifiers survive JSON / CBOR round trips and are never inferred from length.

**Required tests**
- Event and ticket IDs are UUIDv4 values with correct version and variant bits.
- Production ID generation uses a CSPRNG; deterministic generators are only injected by tests.
- Ticket IDs are generated before signing and remain unchanged when signature algorithms or signer order change.
- Event IDs remain stable across rescheduling and operational-key rotation.
- Separate event occurrences and ticket drafts receive independent IDs; duplicate database IDs are surfaced rather than overwritten.
- UUID JSON and CBOR representations round-trip to the same 16 bytes.
- Digest algorithm identifiers are preserved; unknown and disallowed algorithms fail closed.
- Each digest uses the correct domain and canonical input; cross-domain substitution fails.
- Payload, envelope, amendment, and complete-document digest scopes cannot be confused or become self-referential.
- SHA3-512 is selected explicitly for the initial digest profile; no implicit fallback to a library default occurs.
