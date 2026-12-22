# Identity, Identifiers, and Crypto-Agile Hashing

**Status:** Phase 0 design decision baseline. The semantic decisions below are intended to guide Phase 1 contracts and Phase 2 wire-format work. They do not claim that the runtime implementation or MJKTIX V1 wire format is complete.

This document defines the distinction between stable identities, random ticket identifiers, public-key fingerprints, and content digests. It reuses the `MajikHash` abstraction provided by Majik Signature rather than defining a parallel digest format.

## 1. Decisions at a glance

| Value | What it identifies | Required representation / construction |
|---|---|---|
| `eventId` | One event occurrence / event identity | A stable, domain-separated `MajikHash` fingerprint of that event's dedicated genesis identity public-key descriptor. |
| `authorityId` | The generic organization or scoped principal authorizing tickets | A stable opaque authority identifier. It is not the event ID or a public-key fingerprint. |
| `authorityKeyId` | A particular key entry in an authority manifest | A stable key identifier scoped by the authority's key-management rules. |
| `authorityKeyFingerprint` | The exact public key represented by a key descriptor | A domain-separated `MajikHash` of the canonical public-key descriptor. It changes when the key changes. |
| `ticketId` | One issued ticket instance | A CSPRNG-generated 256-bit random identifier, created before signing. It is not a digest. |
| Payload, envelope, roster, policy, update, amendment, and document digests | Exact bytes or canonical records | The `MajikHash` value object with an explicit registered algorithm identifier. |

The identifiers are not interchangeable. In particular, a key fingerprint is not an authority principal ID, a ticket ID is not a content hash, and a content digest is not a trust anchor.

## 2. Event identity

### 2.1 Stable genesis identity

An EventTicket's `eventId` identifies one event occurrence, not the current operational signing key and not the organizer's entire account.

MajikEvent should create or load a dedicated event identity through Majik Key. At creation, it designates one immutable **genesis identity public-key descriptor** for that event. The descriptor is the identity anchor from which the event ID is derived. A single genesis identity key must not be reused for multiple independent event occurrences; create a distinct event-scoped identity key for each event.

Conceptually:

```ts
type EventId = MajikHash;

// The descriptor is public, versioned, and canonicalizable.
// It contains the identity-key algorithm / suite identifier and raw public-key bytes.
```

The event ID is computed once from a domain-separated canonical encoding of that descriptor:

```text
eventId = MajikHash.digest(
  UTF8("MJKTIX:event-id:v1\\0") || deterministicCBOR(genesisIdentityKeyDescriptor),
  HASH_ALGORITHM_ID.SHA3_512
)
```

The exact descriptor schema and byte mapping are Phase 1–2 decisions. The domain label, canonical encoding, and digest algorithm identifier must be part of the protocol definition; do not hash arbitrary JSON serialization or concatenate ambiguous fields.

The V1 design baseline selects `hash:sha3-512` for this fingerprint, subject to confirming that the targeted Majik Signature release exposes the algorithm through its public registry. If it is unavailable, implementation must fail or select another explicitly specified profile; it must not silently fall back to the library's default digest.

### 2.2 Key rotation does not change the event ID

The genesis identity is permanent for the event's identity lineage. Operational signing keys may be rotated, added, retired, or delegated. Those keys receive their own key IDs and fingerprints and are authenticated through signed authority-manifest / key-transition records rooted in the previously trusted identity.

A rotation changes the active `authorityKeyFingerprint`; it does not recalculate `eventId`. Never derive `eventId` from the current signer key set, the current roster, or a mutable manifest. The event ID remains fixed even when the operational signing algorithms or keys change.

If an event identity root is compromised or must be recovered, the recovery / continuity procedure must be explicit and independently trusted. A new key must not silently replace the genesis identity or rewrite the event ID.

### 2.3 Relationship to `MajikKey.fingerprint`

The currently documented `MajikKey.fingerprint` is a Base64-encoded SHA-256 digest of a MajikKey's X25519 public key and is used as a stable MajikKey account identifier. It is not currently a `MajikHash` value and is not algorithm-agile.

MajikTicket must not silently reinterpret that existing field as a `MajikHash`, change its encoding, or claim it is a SHA3-512 fingerprint. The MajikKey fingerprint may be retained as a provenance / account-reference field where useful, but the MJKTIX `eventId` defined here is a separate, domain-separated `MajikHash` over the designated genesis identity public-key descriptor. This preserves compatibility with existing MajikKey identity semantics while allowing the MJKTIX identifier format to carry an explicit digest algorithm.

A cryptographic fingerprint is collision-resistant, not mathematically guaranteed to be unique. The dedicated-key-per-event rule is part of the identity model; applications must still handle an unexpected duplicate identifier as an error.

## 3. Authority and key identifiers

`authorityId` identifies the organization or scoped authority that is responsible for the entitlement. It is stable across that authority's events and may be shared by multiple event identities. For an event ticket, the event's authority is supplied by MajikEvent; MajikTicket treats it as an opaque generic identifier.

Keep these fields distinct:

- `authorityId`: the authority principal.
- `eventId`: the event occurrence, when the profile is event-entry.
- `authorityKeyId`: the key's stable identifier in the authority's key manifest.
- `authorityKeyFingerprint`: a `MajikHash` fingerprint of the exact public-key descriptor for that key.

An authority may have multiple active or historical keys. Each key has its own fingerprint. A key transition must be authenticated; the new fingerprint is not trusted merely because it is present in a ticket.

## 4. Ticket identity

### 4.1 Generate before signing

`ticketId` is a random 256-bit identifier generated from a cryptographically secure random number generator when the draft is created, before any signer creates a signature.

The ticket ID is included in the canonical ticket payload and every purpose-specific statement that must bind to that ticket. It is immutable after draft creation and through finalization, redemption, replacement, and audit.

Do not derive `ticketId` from a signature or signature envelope. The signature authenticates a payload that already contains `ticketId`; deriving the ID from that signature would create a circular dependency. It would also make identity depend on signer order, algorithm choice, signature encoding, and changes to the proof bundle.

Do not use timestamps, counters, random-looking UUID text without a defined generator, or a digest of ticket contents as substitutes for the specified 256-bit CSPRNG value.

### 4.2 Serialization

The logical `TicketId` is exactly 32 bytes.

- **CBOR:** encode it as a native 32-byte byte string.
- **JSON:** encode it as exactly 64 lowercase hexadecimal characters, with no prefix.
- **CLI:** display the lowercase hexadecimal form and accept that same form for lookup operations.

The factory is responsible for generating the ID. An import / parse operation preserves the existing ID and must not generate a replacement. A replacement ticket gets a new random ID and a separately authenticated supersession relationship to its predecessor.

Random generation makes accidental collision negligibly likely; it does not create a mathematical uniqueness guarantee. Implementations must use a CSPRNG and must never silently accept malformed or wrong-length IDs.

## 5. MajikHash for digests and fingerprints

### 5.1 Reuse Majik Signature's format

MajikTicket must reuse the public `MajikHash` abstraction and registered algorithm identifiers from Majik Signature. It must not create a second hash registry, custom digest envelope, or ad hoc string format.

Use the supported public package export from `@majikah/majik-signature`; do not couple the adapter to private source paths. Confirm the package version and available public API during Phase 1 before implementation.

A `MajikHash` records both the digest algorithm and digest bytes. Algorithm identity must never be inferred only from output length.

The existing Majik Signature representation is:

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

In CBOR, `hash` is a native byte string rather than a hexadecimal text string. The exact CBOR map encoding remains subject to the deterministic MJKTIX wire profile. Use `MajikHash.toJSON()` / `MajikHash.toCBOR()` and the corresponding validated constructors rather than manually rebuilding the representation.

The V1 digest baseline selects `hash:sha3-512` for event identity fingerprints and protocol content digests, provided the targeted Majik Signature release supports it. Call the digest API with the explicit algorithm identifier; do not rely on an implicit default such as SHA-256. Future protocol versions or explicitly negotiated profiles may allow other registered algorithms. Each stored digest retains its own `alg` value, and verifiers must enforce the protocol / policy allowlist.

### 5.2 Digest fields

Use `MajikHash` for digest-valued fields, including:

- `authorityKeyFingerprint` and other public-key fingerprints defined by MJKTIX.
- `signerRosterDigest` and authority / signer-policy digests.
- `ticketPayloadDigest`: the canonical signed payload bytes before signature collection.
- `signatureEnvelopeDigest`: the exact canonical Majik Signature envelope after its required seal is applied.
- `previousAmendmentDigest` and predecessor links in authority-context update chains.
- Base-ticket and supersession document digests, where a protocol record needs to bind exact prior content.
- `ticketDocumentDigest`: the complete finalized .mjktix byte sequence, for external references, receipts, indexes, or transport metadata.

Do not convert a digest to an untyped hexadecimal string in the domain model and discard its algorithm identifier. Human-readable hex is only a presentation form.

### 5.3 Distinct digest scopes

Each digest must state exactly what bytes it commits to:

- **Payload digest:** the deterministic canonical payload, excluding signatures and finalization metadata.
- **Envelope digest:** the sealed signature envelope, including the seal, but excluding the separate finalization attestation that authenticates it.
- **Amendment / update digest:** the versioned canonical record defined by that protocol, with any self-referential digest field excluded as specified.
- **Document digest:** the complete final serialized .mjktix bytes.

A document must not contain a digest of its own complete bytes as a field inside those same bytes. That would be self-referential. Store the complete document digest externally or in a separate authenticated record. Similarly, the finalization attestation is stored beside the envelope it authenticates, not inside the envelope digest's input.

### 5.4 Domain separation and canonical input

Every protocol digest must hash a domain-separated, canonical byte sequence. Use a distinct fixed label for each semantic purpose (for example, `MJKTIX:event-id:v1`, `MJKTIX:authority-key:v1`, `MJKTIX:ticket-payload:v1`, `MJKTIX:signature-envelope:v1`, and `MJKTIX:authority-update:v1`).

The exact prefix framing and canonical CBOR structures are Phase 2 decisions. Labels must be versioned, unambiguous, and included in conformance vectors. Never hash a plain `JSON.stringify()` result, locale-dependent text, or ambiguous field concatenation.

Hash algorithm agility does not mean a verifier accepts every registered algorithm automatically. The protocol version and authority policy define the accepted algorithm set. Unsupported, disallowed, or unknown critical identifiers fail closed. No downgrade retry or digest-algorithm inference is allowed.

## 6. Security properties and non-claims

- Hashing a public key with SHA3-512 does not turn the underlying key or signature scheme into a post-quantum key. Key-agreement and signature security are governed by their respective algorithms and trust model.
- A hash fingerprint provides a compact collision-resistant reference, not proof that the associated public key belongs to a real-world person or organization.
- A random ticket ID is an opaque identifier, not a bearer secret or authorization proof. Ticket validity still depends on required signatures, authority trust, policy, expiry, status, and redemption state.
- A valid content digest detects a mismatch only when the expected digest is obtained from a trusted or authenticated source.
- Retain old algorithm identifiers and verification support for the intended archival period; do not rewrite historical identifiers just because a newer algorithm is added.

## 7. Phase gates and required tests

**Phase 1**
- Confirm the targeted Majik Signature package version, public `MajikHash` export, registry constants, constructors, and JSON / CBOR behavior.
- Define public branded types for `EventId`, `TicketId`, `AuthorityId`, key IDs, and digest-bearing fields.
- Define the Majik Key identity descriptor consumed by MajikEvent and the generic provider contracts.
- Specify CSPRNG injection for deterministic tests without weakening production randomness.

**Phase 2**
- Freeze the canonical public-key descriptor, domain-separation labels, prefix framing, digest scopes, and CBOR mappings.
- Publish golden vectors for event ID, key fingerprint, payload digest, envelope digest, update-chain predecessor, and ticket document digest.
- Verify that digest algorithm identifiers survive JSON / CBOR round trips and are never inferred from length.

**Required tests**
- Ticket IDs are generated before signing, are exactly 32 bytes, and survive parse / serialize round trips unchanged.
- Ticket IDs do not depend on signature bytes, signer order, or algorithm profiles.
- Event IDs remain stable across operational-key rotation and ordinary event rescheduling.
- Independent events receive different genesis identities; accidental reuse of one genesis key is rejected or surfaced.
- Existing `MajikKey.fingerprint` values are not silently reinterpreted as `MajikHash`.
- Digest algorithm identifiers are preserved; unknown and disallowed algorithms fail closed.
- Each digest uses the correct domain and canonical input; cross-domain substitution fails.
- Payload, envelope, amendment, and complete-document digest scopes cannot be confused or become self-referential.
- SHA3-512 is selected explicitly; no implicit fallback to a library default occurs.
