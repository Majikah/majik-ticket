# MJKTIX — MajikTicket Document and Container Specification

**File extension:** .mjktix  
**Format identifier:** MJKTIX  
**Proposed media type:** application/vnd.majikah.mjktix (proposal only; registration not asserted)  
**Specification version:** 0.1 (design draft)  
**Proposed current protocol:** MJKTIX V1  
**Proposed payload schema:** 1  
**Proposed container version:** 1  
**Status:** Phase 0 proposal. The schema, exact Majik Signature proof mapping, deterministic-CBOR wire mapping, and conformance vectors are not frozen.

## 1. Purpose and scope

MJKTIX defines a portable, versioned ticket document for authorizing a bounded action. It is intended for event admission, queues, boarding, reservations, claim stubs, access passes, and future ticket profiles.

A ticket describes:
- Which ticket authority authorizes the entitlement.
- Which actor issued it.
- Which additional staff signatures are required.
- What profile-specific action or access is granted.
- When the ticket becomes valid and when it expires.
- How many times it may be redeemed.
- Whether it is bearer-based or holder-bound.
- Which recipient-acceptance policy applies.
- Which signature algorithms and signer roles are mandatory.

The ticket's authenticity is established by proofs over a canonical payload and by verifier-supplied authority trust. Parsing a ticket is not verification. Verification is not redemption.

MajikTicket is a protocol and SDK, not a ticket marketplace, payment processor, identity provider, trusted clock, or guaranteed global replay-prevention service.

## 2. Normative language and terminology

The key words **MUST**, **MUST NOT**, **REQUIRED**, **SHOULD**, **SHOULD NOT**, and **MAY** express proposed protocol requirements. Because this document is a draft, implementations should not claim MJKTIX V1 conformance until the specification is frozen and conformance vectors are published.

- **Ticket authority:** organization or scoped entity that authorizes the entitlement and provides the mandatory authority-role signature.
- **Event owner:** the event-profile authority represented by the dedicated MajikEvent event-owner key.
- **Issuer:** actor responsible for issuing a particular ticket.
- **Staff signer:** additional authority-authorized co-signer.
- **Holder:** party presenting or using the ticket.
- **Verifier:** parses and evaluates authenticity / eligibility.
- **Redeemer:** verifier that also consumes allowance in a durable ledger.
- **Ticket profile:** schema and meaning of the ticket-specific claims.
- **Trust anchor:** authority public key provisioned independently of the ticket.
- **Canonical payload:** deterministic byte representation authenticated by ticket signatures.
- **Redemption:** stateful recording that a ticket has been used.

## 3. Document model

The outer document is conceptually:

~~~ts
interface MjktixDocumentV1 {
  format: "MJKTIX";
  protocolVersion: 1;
  containerVersion: 1;
  payload: MajikTicketPayloadV1; // schema: MJKTIX-PAYLOAD, schemaVersion: 1
  proofs: TicketProofBundleV1;
}
~~~

The versions are separate:
- protocolVersion selects MJKTIX V1 security and processing semantics.
- payload.schemaVersion selects the logical ticket payload schema.
- containerVersion selects the outer file / encoding rules.
- payload.profile.version selects the profile-specific claims schema.
- The embedded Majik Signature protocol / envelope version selects the signature representation and processing rules.

A future protocol generation receives its own isolated handler and explicit dispatch path. No parser may reinterpret an unsupported version using an older or weaker handler.

## 4. Mandatory secret exclusion

A .mjktix document MUST NOT contain private or secret key material of any kind. This includes authority, issuer, staff, and holder private signing keys; KEM / key-agreement private keys; seeds; mnemonics; recovery phrases; passphrases; unlocked account exports; symmetric content keys; derived shared secrets; reusable activation secrets; and raw key-vault backups.

This prohibition applies to ticket payloads, proof bundles, public metadata, profile claims, extensions, JSON exports, CBOR fields, and transport encodings.

A ticket MAY contain public-key descriptors, public-key fingerprints, key IDs, algorithm IDs, signatures, signed policy descriptors, and public verification evidence. Embedded public keys are not trusted solely because the file contains them. The authority key must be resolved from independently trusted authority configuration; actor keys must be authorized through authority-authenticated policy / roster material.

Parsers and serializers MUST use explicit allowlisted schemas and reject secret-field injection at security-relevant boundaries. Extensions MUST contain public, bounded data only. The SDK cannot reliably infer whether arbitrary application-defined text is secret, so extension authors remain responsible for supplying non-secret values.

## 5. Proposed V1 payload schema

The following is a logical shape, not a frozen wire-level TypeScript declaration:

~~~ts
interface MajikTicketPayloadV1 {
  schema: "MJKTIX-PAYLOAD";
  schemaVersion: 1;

  ticketId: TicketId; // 32-byte CSPRNG identifier generated before signing.

  authority: {
    authorityId: string;
    authorityKeyId: string;
    authorityKeyFingerprint: MajikHash;
    authorityPolicyVersion: number;
    signerRosterDigest: MajikHash;
  };

  issuer: {
    issuerId: string;
    signerId: string;
    keyId: string;
  };

  profile: {
    id: string;
    version: number;
  };

  issuedAt: string;
  validity: {
    validFrom?: string;
    expiresAt: string; // REQUIRED
  };

  usage:
    | { mode: "single" }
    | { mode: "limited"; maximumRedemptions: number }
    | { mode: "unlimited" };

  holder:
    | { mode: "bearer" }
    | {
        mode: "bound";
        subjectId: string;
        keyBindingFingerprint?: MajikHash;
      };

  recipientPolicy:
    | { mode: "none" }
    | { mode: "required"; holderKeyBindingFingerprint: MajikHash };

  signingPolicy: {
    policyId: string;
    policyVersion: number;
    requiredRoles: ["authority", "issuer"];
    additionalStaff:
      | { mode: "none" }
      | { mode: "explicit"; signerIds: string[] }
      | { mode: "all"; groupId: string }
      | { mode: "threshold"; groupId: string; minimum: number };
    requiredAlgorithms: string[];
  };

  profileData: Record<string, JsonValue>;
  extensions?: TicketExtensionV1[];
}

interface TicketProofBundleV1 {
  signatureEnvelope: MajikSignatureEnvelopeV2;
  finalizationAttestation?: TicketFinalizationAttestationV1;
}

interface TicketExtensionV1 {
  namespace: string;
  critical: boolean;
  value: JsonValue;
}
~~~

The authority, issuer, and signingPolicy descriptors are authenticated claims. The verifier still resolves the authority trust anchor independently and validates actor authorization against the authority-authenticated roster / manifest. The `signerRosterDigest` binds the ticket to the exact roster snapshot used during issuance. Digest-valued fields use the `MajikHash` value object; identifier and encoding semantics are defined in [Identity, identifiers, and crypto-agile hashing](docs/IDENTITY_AND_HASHING.md). For an event-entry profile, `profileData.eventId` is an `EventId` (`MajikHash`), not an arbitrary string.

For acceptance-required tickets, the holder key binding must be established before the proof policy is finalized. A bearer ticket with no known holder key cannot claim to contain a pre-issuance holder acceptance.

### 5.1 Ticket authority

Every ticket MUST identify its ticket authority and the authority key ID required to sign it. The authority is the organization or scoped entity responsible for authorizing the ticket entitlement. For an event-entry ticket, the dedicated event-owner key managed by MajikEvent fulfills this role; queue, boarding, reservation, claim, and access profiles may use another authority implementation. The private key / seed is never embedded in the ticket.

The authority public key MUST be obtained from independently provisioned trust material. A ticket-supplied authority key may be used as a display / lookup hint but cannot establish trust on its own.

### 5.2 Issuer and staff signer identities

The issuer descriptor identifies the actor who issued the ticket. Every finalized ticket MUST carry a distinct issuer-purpose signature in addition to the authority signature.

Additional staff signers are authorized by the event's signed roster / policy. A staff signature does not satisfy the authority or issuer role. Signer IDs must be unique and must map to the expected public-key descriptor and role.

V1 should require the authority and issuer signing identities to be distinct. One public key cannot be counted twice to satisfy two distinct required signer identities.

### 5.3 Ticket profile

The profile ID and version select a typed schema for profileData. Proposed initial profile IDs include:
- event-entry
- queue
- boarding
- reservation
- claim
- access

Profile data is bounded and authenticated as part of the canonical payload. Profiles cannot relax common ticket requirements. An unknown critical profile MUST fail closed. Unknown non-critical extensions may be retained as opaque public data only if their bounds and canonical representation are well-defined.

### 5.4 Validity

Every finalized ticket MUST contain an absolute validity.expiresAt timestamp. There is no perpetual ticket in the V1 proposal.

validFrom is optional; when absent, the ticket becomes eligible according to the event's defined issuance-time rule. Timestamps must use a single canonical UTC representation. The verifier must reject malformed timestamps and invalid intervals.

An API may accept a relative duration such as validForSeconds, but it MUST resolve that duration into an absolute expiresAt before canonicalization and signing. The relative input is not carried as an alternative authority in the finalized ticket.

The verifier evaluates validity with an injected clock and explicit bounded skew configuration. A local timestamp is not a trusted clock.

### 5.5 Usage policy and redemption state

The proposed usage modes are:
- single: exactly one successful redemption is permitted.
- limited: at most maximumRedemptions successful redemptions are permitted; the maximum is a positive safe integer.
- unlimited: repeated redemptions are permitted until expiresAt, subject to the profile and authority policy.

Usage policy is immutable and signed. Actual redemption count MUST NOT be stored by editing the ticket. It is maintained in a durable redemption ledger keyed by event and ticket ID.

A verifier without a redemption store can authenticate the ticket and evaluate its time / profile policy, but it cannot assert that a single-use or limited-use allowance remains unspent. A redeemer must perform an atomic check-and-record operation.

A local ledger enforces usage only within its shared state boundary. Independent disconnected scanners cannot globally enforce a one-time or N-use limit without coordination. Implementations MUST expose this limitation and MUST NOT imply otherwise.

### 5.6 Holder and recipient policy

holder.mode = bearer means the ticket is not cryptographically bound to a specific holder. Possession is sufficient for the holder dimension, subject to all other verification and redemption checks.

holder.mode = bound associates the ticket with an opaque subject identifier and optional public-key binding. A bound ticket requires the verifier's configured holder proof / binding policy.

recipientPolicy.mode = none is the default. required requires an acceptance signature over a purpose-specific statement bound to the exact ticket payload digest and holder key binding.

Holder acceptance, proof of possession, and real-world identity proof are separate. Holder acceptance MUST NOT create or expand ticket rights.

## 6. Canonical signed payload

All security-relevant ticket claims MUST be authenticated. The canonical payload includes the format and protocol context, ticket ID, authority identity and policy version, issuer identity, profile ID / version and profile data, validity, usage policy, holder / recipient policy, signer policy, required algorithms, and every critical extension.

The exact canonicalization algorithm and domain-separation labels are Phase 2 decisions. It must be deterministic across supported runtimes and must not depend on object insertion order, locale, platform time formatting, or non-canonical JSON stringification.

The signature statement must bind at least:
- A MJKTIX-specific domain-separation label.
- Protocol and payload schema versions.
- The 32-byte ticket ID and authority ID; event ID, when relevant, is included in event-entry profile data.
- The canonical payload digest as a `MajikHash` value, including its algorithm identifier.
- Signer ID, role, and signature purpose.
- The exact required algorithm policy.

A signature for one purpose (ticket authority, issuer, staff approval, holder acceptance, or finalization) MUST NOT be reinterpreted as a different purpose.

## 7. Signature and trust model

### 7.1 Mandatory authority proof

Every finalized ticket MUST include a valid signature in the mandatory `authority` role. The verifier MUST compare the authority key ID / public-key identity against independently trusted authority configuration. For an EventTicket, the dedicated MajikEvent event-owner key fulfills this role.

This requirement is unconditional. No issuer, staff, recipient, embedded key, or cloud service signature can substitute for the authority proof.

### 7.2 Mandatory issuer proof

Every finalized ticket MUST include a separate issuer-purpose signature. The issuer's key and role must be authorized by the ticket authority through the roster / manifest snapshot associated with the ticket.

### 7.3 Additional staff signers

Staff signature requirements are fixed by the authenticated signing policy before signatures are collected. Proposed policy shapes:
- None beyond mandatory authority and issuer roles.
- Explicit signer set.
- All members of a named authorized group.
- Threshold of distinct active signers from a named group.

Thresholds count distinct authorized signer IDs and their distinct key bindings, not raw records. A single key cannot satisfy multiple signer identities by aliasing. Authority and issuer roles remain mandatory regardless of staff policy.

The precise signer-allowlist / threshold representation must be aligned with the Majik Signature V2 envelope contract during Phase 1 / Phase 3.

### 7.4 Algorithm agility and authority-selected requirements

The authority policy selects an exact required algorithm set from algorithms supported by the targeted Majik Signature release. The proposed V1 default is the Majik Signature Hybrid Standard profile (Ed25519 + ML-DSA-87), subject to confirmation against the supported registry at implementation time.

The exact selected set is fixed before the first signer signs. Every required signer must complete every algorithm in the set. The verifier MUST reject:
- Missing algorithm components.
- Partial hybrid signatures.
- An algorithm not allowed by authority policy.
- Silent fallback to a weaker algorithm.
- A signer-specific reduction of the required set.
- Unknown critical algorithm identifiers.

The list of identifiers is protocol data, not an instruction to implement cryptographic primitives in MajikTicket. Majik Signature owns algorithm execution and verification.

### 7.5 Signature expiration

Ticket business expiry and Majik Signature signature expiration are separate:

- validity.expiresAt determines whether the ticket may be redeemed.
- Each required Majik Signature record has a cryptographic validUntil bound.
- A signature remaining cryptographically valid after the ticket expires does not permit redemption.
- A signature expiring before the ticket's business expiry must not make an otherwise eligible ticket unverifiable during its promised validity.

The proposed V1 invariant is that each required signature's validUntil is present and is not earlier than the ticket's expiresAt. A policy may set it later for post-expiry audit verification. Final semantics must be verified against Majik Signature's actual expiry-verification behavior before this section is frozen.

### 7.6 Envelope seal and finalization attestation

Every finalized ticket MUST carry a Majik Signature V2 multi-signature envelope and a valid envelope seal. The envelope contains the authority, issuer, required staff, and optional required holder signature records.

The seal is an integrity commitment over the current envelope. It is not a signature, does not identify the sealer, and is not physical write protection.

Every finalized ticket MUST also carry a separate authority-signed finalization attestation over the exact sealed envelope and ticket context. The attestation must bind at least:
- MJKTIX protocol, schema, and container versions.
- Ticket ID and authority ID.
- Canonical payload digest.
- Sealed-envelope digest, including the seal.
- Seal hash / seal timestamp where provided by the Majik Signature contract.
- Authority key ID / sealedBy identity.
- Exact required algorithm set and signer-policy digest.
- Finalization timestamp.

The attestation is stored beside, not inside, the envelope it authenticates, avoiding recursive hashing. Replacing the envelope and recomputing an unkeyed seal must invalidate the authority attestation.

The exact V2 method names, byte mapping, envelope policy, and timestamp semantics must be checked against the targeted Majik Signature SDK. MJKTIX must not assume behavior that the adapter has not verified.

### 7.7 Key rotation and delegation

Ticket-authority key rotation must be authenticated by the previously trusted authority key or an independently trusted organization root. For an event ticket, this includes the event-owner key transition. A new key cannot become trusted merely because a new ticket announces it.

Issuer and staff key enrollment, role changes, and removal must be covered by an authority-authenticated roster / manifest version. Old finalized tickets must remain verifiable under their historical signer snapshot, subject to explicit revocation / compromise policy.

The authority-manifest and key-transition representation is not finalized in this draft.

### 7.8 Authority-context updates, event rescheduling, and ticket amendments

A finalized ticket document is immutable. Authority context may change after issuance, but that change MUST be represented by a separate authenticated update record; it MUST NOT be implemented by appending signatures to, replacing the envelope in, or reserializing the original `.mjktix` document.

For an event-entry ticket, the event schedule is authority context maintained by MajikEvent. A postponement or reschedule MUST retain the same permanent `eventId` when it remains the same underlying event. The `eventId` is the `MajikHash` fingerprint of the dedicated event's genesis identity public-key descriptor; it is created once and does not change when operational signing keys rotate. The identity key must be dedicated to one event occurrence. MajikEvent publishes a signed schedule-amendment record containing at least the event ID, authority ID, monotonically increasing schedule revision, previous revision, previous-record digest, issue time, effective time, and the new schedule fields. The authority signature is mandatory; additional signer requirements follow the authenticated event policy. The amendment chain is append-only and each revision is bound to its predecessor.

An event-entry ticket records the stable event ID and the schedule revision known at issuance in its profile-specific claims. Mutable schedule fields (such as current start time, end time, or venue) belong to the authenticated event context and should not be duplicated as independently authoritative ticket claims. At verification, MajikTicket consumes an authenticated authority-context result through a generic resolver interface. An issuance-time schedule snapshot retained for display or audit must be identified as historical, not as the current schedule. The event-specific record format and scheduling API belong to MajikEvent; MajikTicket MUST NOT import or instantiate MajikEvent. A verifier must report whether the resolved schedule is current, stale, missing, incomplete, or invalid. Offline verification cannot prove that no newer amendment exists unless the verifier has received an appropriately fresh update or trusted checkpoint.

An event schedule update does not modify a ticket's `validity.expiresAt` or any other signed ticket claim. For an event ticket, the ticket expiry should cover the actual permitted admission window and an explicit operational grace period. If a rescheduled event moves beyond the signed expiry, the initial V1 policy is to reject the expired ticket and issue a replacement ticket with a new ticket ID and a signed supersession relationship. The event update alone MUST NOT extend ticket validity.

A future ticket-scoped amendment facility may allow narrowly allow-listed changes such as an expiry extension. Such an amendment MUST be a separate signed document that references the exact base-ticket digest, ticket ID, monotonic amendment sequence, and previous-amendment digest. The original ticket bytes and proof bundle remain unchanged. Its signer policy, allowable fields, effective-time rules, digest-chain validation, and interaction with Majik Signature archival / expiration semantics are Phase 1–2 design gates. No amendment may silently increase usage allowance, change holder binding, or broaden the entitlement. Until that facility is specified and implemented, ticket-level changes requiring new claims or validity beyond the original expiry use a replacement ticket.

A cancellation is a distinct authority-status update. It MUST NOT be represented as a schedule amendment or in-place ticket mutation.
## 8. JSON representation

JSON is a secondary authoring and inspection form. It may be used for unsigned ticket drafts, diagnostic output, and tooling interoperability.

JSON is not the normative .mjktix file and must not create a second signed interpretation. Binary and JSON parsers must normalize into the same typed model, run shared validation, and use the same canonical payload builder.

JSON object key order is not a source of signature meaning. Floating-point values should be excluded from security-relevant numeric fields; use bounded safe integers and canonical timestamp strings. `MajikHash` values use the shared JSON form `{ "alg": "hash:...", "hash": "lowercase-hex" }`; the algorithm identifier is mandatory. A `TicketId` is represented as exactly 64 lowercase hexadecimal characters.

## 9. CBOR and .mjktix representation

### 9.1 Normative binary representation

MJKTIX V1 is proposed as exactly one RFC 8949 core-deterministic CBOR data item representing MjktixDocumentV1.

The file contains no ZIP wrapper, archive directory, JSON prefix, or alternate binary mode. The CBOR map carries the format marker and explicit version fields. The format identifier is MJKTIX.

The file is the complete document. A transport such as QR or NFC may carry the bytes directly or use a separately documented encoding, but must not change the authenticated ticket semantics.

### 9.2 Deterministic encoding profile

The V1 CBOR profile must define and test:
- Core-deterministic map-key ordering.
- Definite-length encoding rules.
- Integer representation and safe-integer constraints.
- Text normalization requirements, if any.
- Byte-string mapping for public keys, signatures, fingerprints, and digests.
- `TicketId` as an exact 32-byte CBOR byte string.
- `MajikHash` digest values with an explicit `alg` identifier and a native CBOR byte string for `hash`; digest algorithms are never inferred from length.
- Timestamp representation.
- Duplicate map-key rejection.
- Floating-point exclusion or precise allowed representations.
- Maximum document size, depth, map / array entries, string lengths, and byte-string lengths.

No implementation may rely on a decoder's permissive defaults without post-decode conformance validation. The exact profile will be frozen in Phase 2.

### 9.3 Document and signature mapping

The normalized TypeScript model may represent public binary material as Base64url or typed byte arrays according to the approved API. The wire mapper converts only schema-defined binary fields to CBOR byte strings. It must not guess that arbitrary strings are binary data.

The Majik Signature envelope must be mapped according to its supported public serialization contract. MajikTicket must not independently re-encode or reinterpret signature internals.

### 9.4 Parsing and version dispatch

A parser must:
1. Enforce a maximum input size before allocation-heavy processing.
2. Decode one CBOR data item using bounded limits.
3. Reject trailing data or multiple top-level items.
4. Reject malformed / duplicate / disallowed CBOR constructs.
5. Read only the minimum version discriminator fields required for dispatch.
6. Select exactly one protocol and container handler.
7. Validate the complete V1 schema and proof structure.
8. Return a parsed but untrusted ticket value.

An unknown protocol or container version fails closed. The parser must not retry a different handler after a failure.

## 10. Factory, verification, and redemption contracts

The factory should offer unambiguous operations such as:
- Create a validated unsigned draft.
- Parse a JSON-compatible object.
- Parse JSON text.
- Parse CBOR bytes.
- Parse complete .mjktix bytes.
- Serialize to canonical CBOR / .mjktix.
- Produce secondary inspection JSON.

The verifier must return a structured result and evaluate authority trust, mandatory signer roles, additional signer policy, exact algorithms, envelope seal, finalization attestation, holder policy, profile rules, validity, and cached status data.

The redeemer additionally requires a durable redemption store. It atomically checks and consumes the allowed usage count and records a receipt. A stateless verifier must never claim that a ticket is unused merely because its signatures are valid.

## 11. Bounded input and parser hardening

V1 implementation must define hard ceilings for:
- Total file bytes.
- CBOR nesting depth.
- Total map / array entries.
- Text-string and byte-string length.
- Number of extensions and profile-specific fields.
- Number of signers and signature records.
- Public-key and signature byte lengths.
- Ticket profile data size.

Applications may configure stricter limits but cannot raise protocol hard ceilings. Oversized, malformed, ambiguous, or deeply nested documents fail before expensive cryptographic verification.

## 12. Validity, redemption, revocation, and offline use

A valid ticket may be expired, not-yet-valid, revoked, or already consumed. Verification and redemption results must preserve these distinctions.

Redemption state is external to the immutable ticket. A local ledger can coordinate use across the devices that share it. Independent disconnected devices cannot enforce a single global allowance.

Revocation and cancellation require authenticated status records or lists. An offline verifier can only apply the status data it has received; it must expose freshness and cannot infer that the latest status is known.

The exact status-record, receipt, and ledger synchronization formats are later-phase decisions.

## 13. Extensions and unknown fields

Extensions are namespaced and carry a criticality flag. Unknown critical extensions fail closed. Unknown non-critical extensions may be preserved only when their bounds, encoding, and canonical signed representation are unambiguous.

Extensions contain public data only. They cannot contain private keys, seeds, mnemonics, passphrases, reusable secrets, or unbounded opaque structures.

The core protocol owns common invariants. A profile or extension cannot override authority signature, issuer signature, exact algorithm policy, expiry, secret exclusion, or immutable usage claims.

## 14. Versioning and compatibility

The following versions are independent:
- MJKTIX protocol version.
- Payload schema version.
- Container version.
- Ticket profile version.
- Majik Signature envelope / protocol version.

A protocol version defines security semantics and a handler. New optional payload fields do not automatically require a new protocol generation if the schema's compatibility rules explicitly permit them. A change to required signer roles, canonicalization, proof purpose, algorithm semantics, expiry semantics, or redemption meaning may require a new protocol or payload schema version.

Every parser uses strict version dispatch. No downgrade or cross-version retry is allowed. Legacy support must be explicit and isolated.

## 15. Required conformance vectors

Before V1 freeze, publish vectors for:
- Valid authority + issuer ticket.
- Valid ticket with additional staff co-signers.
- Required holder acceptance.
- Each supported usage mode.
- Ticket before, at, and after expiry boundaries.
- Exact multi-algorithm signature policy.
- Missing / duplicate / unauthorized signer.
- Signer-role substitution and threshold duplication.
- Invalid seal and invalid finalization attestation.
- Altered payload and altered envelope.
- Unknown version and critical extension.
- Duplicate map keys, trailing data, malformed and oversized CBOR.
- Deterministic re-encoding across supported runtimes.
- Duplicate and exhausted redemption attempts using a reference ledger.

## 16. Open specification decisions

The following remain open and must be resolved before V1 is frozen:

1. Exact V1 field names, required fields, and CBOR integer / text map keys.
2. Whether profile data is represented as a typed map or a profile-specific tagged structure.
3. Canonicalization and domain-separation values.
4. Exact authority manifest / signer roster / key-transition representation.
5. Whether staff all-of / threshold policy snapshots are embedded, referenced, or both.
6. Exact distinction and public representation of issuer versus staff co-signer roles.
7. Exact Majik Signature V2 signer allowlist, algorithm rule, seal, finalization, and expiry adapter contracts.
8. Whether signature validUntil is mandatory per signer and exact archival-verification semantics.
9. How holder key binding and acceptance are established for bound and bearer tickets.
10. Hard parser and profile bounds.
11. Redemption receipt structure, ledger transactions, quota allocation, and multi-device conflict policy.
12. Signed revocation / cancellation and freshness representation.
13. Whether a signed authority manifest is embedded in tickets or provisioned separately for offline verification.
14. Transport encoding for QR / barcode / NFC without changing the normative .mjktix bytes.
15. Proposed media-type registration and any future registry requirements.
16. Exact genesis identity-key descriptor schema and domain-separated event-ID input framing, to be frozen with Majik Key / MajikEvent in Phase 1–2.

Until these decisions are closed, MJKTIX V1 is a design draft, not a stable interoperability contract.


See also [Identity, identifiers, and crypto-agile hashing](docs/IDENTITY_AND_HASHING.md) for the normative identifier distinctions, digest scopes, and required test cases.
