# MJKTIX — MajikTicket Document and Container Specification

**File extension:** .mjktix  
**Format identifier:** MJKTIX  
**Proposed media type:** application/vnd.majikah.mjktix (proposal only; registration not asserted)  
**Specification version:** 1.0.0 (MJKTIX V1)  
**Current protocol:** MJKTIX V1  
**Payload schema:** 1  
**Container version:** 1  
**Status:** Normative MJKTIX V1.0.0 specification. The reference TypeScript SDK implements deterministic-CBOR ticket documents, strict protocol dispatch, canonical payload/digest handling, issuance, consumer verification, authority trust records, durable local redemption, receipt reconciliation, and transport-neutral receipt synchronization. The declared Node.js support floor is `>=22.12.0`; CI validates the floor and the current Node.js 24 line, including live HTTPS transport integration tests. This specification describes the implemented V1 contract and explicitly identifies the application-owned and future-version capabilities that are not V1 guarantees.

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

The key words **MUST**, **MUST NOT**, **REQUIRED**, **SHOULD**, **SHOULD NOT**, and **MAY** express normative requirements of this specification. They are to be interpreted as requirements on a conforming MJKTIX V1 implementation.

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
  metadata?: TicketMetadata; // bounded display-only data; never authenticated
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

Parsers and serializers MUST use explicit allowlisted schemas and reject secret-field injection at security-relevant boundaries. The current SDK applies a conservative, case- and separator-insensitive property-name denylist to high-confidence secret-bearing names, including private/secret keys, seeds, mnemonics, recovery phrases/codes, passphrases, passwords, reusable credentials/tokens, symmetric/content keys, and key-vault or account backups. This is a structural safeguard, not secret-value detection: the SDK MUST NOT claim to identify secrets hidden in arbitrary text values. Extensions MUST contain public, bounded data only, and extension authors remain responsible for supplying non-secret values.

## 5. MJKTIX V1 payload schema

The logical payload is the Phase 1 ticket-document model expressed as a versioned V1 wire schema. The `metadata` field is deliberately outside this payload and is not signed.

~~~ts
type JsonValue = null | boolean | number | string | JsonValue[] | { [key: string]: JsonValue };

interface TicketExtensionV1 {
  namespace: string;
  name: string;
  version?: number; // omitted means V1
  critical: boolean;
  value: JsonValue;
}

interface MajikTicketPayloadV1 {
  schema: "MJKTIX-PAYLOAD";
  schemaVersion: 1;
  ticketId: TicketId;
  authorityId: AuthorityId;
  issuerId: IssuerId;
  profile: { id: string; version: number; critical: boolean };
  validity: { issuedAt: string; notBefore?: string; expiresAt: string };
  usage:
    | { mode: "single" }
    | { mode: "limited"; maxRedemptions: number }
    | { mode: "unlimited" };
  signingPolicy: {
    authoritySignerId: SignerId;
    issuerSignerId: SignerId;
    authorityKeyId: AuthorityKeyId;
    issuerKeyId: AuthorityKeyId;
    roster: { version: string; digest: MajikHash };
    requiredAlgorithms: string[];
    staff:
      | { mode: "none" }
      | { mode: "explicit"; requiredSignerIds: SignerId[] }
      | { mode: "all-of"; groupId: string; rosterVersion: string }
      | { mode: "threshold"; groupId: string; rosterVersion: string; requiredCount: number };
  };
  holderPolicy:
    | { mode: "bearer"; acceptance: "none" }
    | { mode: "bound"; holderRef: string; publicKeyFingerprint: MajikKeyFingerprint; acceptance: "optional" | "required" };
  profileData: Record<string, JsonValue>;
  extensions?: TicketExtensionV1[];
  transferPolicy:
    | { mode: "non-transferable" }
    | { mode: "transferable"; requiresHolderAcceptance: boolean; maxTransfers?: number };
  authorityContext?: {
    authorityId: AuthorityId;
    profile: { id: string; version: number; critical?: boolean };
    revision: number;
    digest?: MajikHash;
  };
  supersedes?: { ticketId: TicketId; documentDigest: MajikHash; reason?: string };
}
~~~

`validity.issuedAt` is the issuance timestamp. The draft factory's `createdAt` is an authoring timestamp and MUST NOT be substituted for `issuedAt`. The profile-specific `EventTicket` data includes the stable UUIDv4 `eventId` and `scheduleRevisionAtIssue`; event identity is not the generic authority identity.

The wire payload keeps `authorityId` and `issuerId` distinct. Authority/issuer signer IDs and their key IDs, signer-roster reference, staff policy, and exact required algorithm set are carried by `signingPolicy`. Holder acceptance is represented by `holderPolicy.acceptance`; V1 does not introduce a separate recipient-policy field that could conflict with it. `MajikKeyFingerprint` is the canonical Base64 SHA-256 fingerprint of a MajikKey account's X25519 public key. It is not a `MajikHash` value and is never inferred from a digest's length.

The profile identifier and version select the profile validator. The `critical` flag is encoded explicitly in V1; when absent in a compatible authoring object, it normalizes to `true`. Event-entry `profileData.eventId` is encoded as a 16-byte CBOR byte string. Other profile data follows the profile's typed schema and the generic bounded JSON-value rules.

### 5.0.1 Event-entry@1 claims

The built-in `event-entry` profile uses descriptor version `1`. This SDK is not yet released, so the event entitlements in this section are included in the existing profile version without introducing a second event schema version or a profile-version type parameter. Parsers and validators MUST select the exact `(id, version)` pair and MUST NOT infer a version from claim keys or retry with another version.

The profile accepts the existing basic claim shape:
- `eventId`: UUIDv4;
- `scheduleRevisionAtIssue`: positive safe integer;
- optional `admissionClass`, `section`, legacy `seat`, and `gateId`.

A ticket may instead carry a complete explicit admission-entitlement shape in the same profile version. When any entitlement field is supplied, `attendanceMode`, `access`, and `partySize` are all required, and the legacy singular `seat` field MUST NOT be present:
- `eventId`: UUIDv4, encoded using the existing 16-byte event-ID CBOR representation;
- `scheduleRevisionAtIssue`: positive safe integer;
- `attendanceMode`: exactly `in-person`, `online`, or `hybrid`;
- `access`: exactly one of the following:
  - `{ mode: "dates", timeZone, dates }`, with an IANA time-zone identifier and 1–3,660 unique, ascending Gregorian calendar dates in canonical `YYYY-MM-DD` form (years 0001–9999);
  - `{ mode: "sessions", sessionIds }`, with 1–4,096 unique, ascending bounded opaque session references;
- `partySize`: integer from 1 through 10,000, counting the primary attendee and every accompanying guest;
- optional `admissionClass`, `section`, and `gateId`;
- optional `seatAssignments`: unique non-empty bounded references, with exactly `partySize` entries when present;
- optional `inclusions`: at most 128 signed item grants.

Every inclusion has a unique `inclusionId` (maximum 128 characters), an opaque `itemRef` (maximum 512 characters), a `quantity` from 1 through 1,000,000, an acquisition `source`, and a `redemption` schedule.

The source is exactly one of:
- `{ mode: "included" }` for an item bundled without a separate purchase;
- `{ mode: "giveaway", campaignRef? }` for a complimentary promotional, sponsor, or awarded item;
- `{ mode: "paid-addon", purchaseRef }` for a separately purchased item; `purchaseRef` is required.

The redemption schedule is exactly one of:
- `{ mode: "once" }`;
- `{ mode: "per-date", dates }`, only when event access is date-based and every date is in the signed access allowlist;
- `{ mode: "per-session", sessionIds }`, only when event access is session-based and every session ID is in the signed access allowlist.

A quantity is fulfilled atomically once per permitted inclusion scope. The profile does not represent partial fulfilment. The `purchaseRef` links the signed grant to a host-owned order line; it is not payment evidence. MajikEvent MUST independently confirm payment settlement before requesting issuance of a paid-add-on grant.

The validator rejects unknown claim keys, partial entitlement shapes, duplicate identifiers, duplicate/unsorted date or session arrays, malformed date/time-zone values, and scope values outside the signed access allowlist. The existing 1 MiB encoded `profileData` limit remains in force. Basic event-entry@1 claims remain accepted, and all event claims continue to use the same profile descriptor version.

### 5.0.2 Event venue metadata

The event display-metadata `venue` value may be either the existing physical address object or the exact string `"online"`. The address-object fields and coordinate rules remain unchanged. The literal is encoded as a CBOR text string and remains an unsigned metadata value.

Neither `venue: "online"` nor `attendanceMode: "online"` carries a meeting URL, password, bearer token, or join secret. Venue metadata does not prove attendance mode and MUST NOT grant online access. MajikEvent resolves online join authorization after successful ticket verification using its own authenticated access workflow. Hybrid events can retain a physical address in metadata while signing `attendanceMode: "hybrid"`.

Because the outer metadata schema is not independently versioned, older strict metadata readers may reject `venue: "online"`; updated readers continue to accept existing address objects. Metadata is never part of the authenticated payload or canonical ticket digest.

### 5.1 Ticket authority and issuer

`authorityId` and `issuerId` are opaque, bounded principal identifiers, not key IDs or signer IDs. The mandatory authority and issuer signer identities remain separate values in the authenticated signing policy. A verifier resolves the authority trust anchor independently; data embedded in the ticket is never its own trust anchor.

### 5.2 Signer policy

Authority and issuer signer IDs and key IDs MUST be distinct. The exact supported algorithm identifiers are required, unique, and serialized in ascending UTF-8 byte order. The staff policy has exactly one of the `none`, `explicit`, `all-of`, or `threshold` shapes. Explicit signer IDs are unique and sorted. Group policies carry the referenced roster version; they do not embed a new authority-manifest format in MJKTIX V1.

### 5.3 Holder and transfer policy

Bearer tickets use `mode: bearer` and `acceptance: none`. Bound tickets carry an opaque holder reference, an algorithm-tagged public-key fingerprint, and optional or required acceptance. Transfer policy is separate from holder binding and is immutable once signed. The V1 issuance coordinator collects optional or required bound-holder acceptance through an injected holder resolver. The consumer verifier validates holder-purpose proof records and the signed holder policy; the host application remains responsible for enrolling the holder and authenticating the presenter identity supplied to verification.

### 5.4 Extensions and metadata

Extensions are an ordered-on-wire array normalized by `(namespace, name)`, with duplicate pairs rejected. Each extension has a namespace, name, criticality flag, optional positive schema version (omitted means V1), and bounded public JSON value. Unknown critical extensions fail closed. The current SDK does not ship application-defined critical-extension handlers, so it rejects every `critical: true` extension rather than silently treating it as understood. Unknown non-critical extensions may be preserved only when their bounded representation is unambiguous. The criticality flag is part of the canonical signed payload; changing it changes the payload bytes and digest.

Top-level `metadata` is optional display/inspection information only. It is not part of the signed payload, not a source of authority or eligibility claims, and not included in the ticket document digest. Applications MUST NOT display it as authenticated issuer data unless they separately authenticate it.

## 6. Canonical signed payload

All security-relevant ticket claims are authenticated by one deterministic payload representation. The canonical payload is the exact CBOR encoding of the V1 payload map defined in §9, excluding the outer proof map and optional display metadata.

The bytes supplied as the canonical ticket payload are:

~~~text
UTF8("MajikTicket/MJKTIX/V1/payload\0") || deterministicCBOR(payloadMap)
~~~

The domain prefix is exact ASCII followed by one zero byte. No JSON stringification, object insertion order, locale formatting, platform-specific timestamp conversion, or implicit default is part of the transcript.

The canonical payload digest is:

~~~text
MajikHash.digest(canonicalPayloadBytes, HASH_ALGORITHM_ID.SHA3_512)
~~~

Its algorithm identifier remains explicit as `hash:sha3-512`. Digest length is never used to infer the algorithm. The digest is a `MajikHash` value from Majik Signature, not a second MajikTicket hash implementation.

The document digest used by `supersedes.documentDigest` is separately domain-separated over the deterministic-CBOR encoding of the complete outer document with the optional `metadata` field omitted. It therefore covers the payload and proof map but excludes unauthenticated display metadata:

~~~text
UTF8("MajikTicket/MJKTIX/V1/document\0") || deterministicCBOR(documentWithoutMetadata)
~~~

The document digest also uses `hash:sha3-512`. It is calculated only after the proof map is complete. It is not the payload digest and must not be substituted for it.

Signature purposes, Majik Signature envelope canonicalization, envelope policy hashing, seal semantics, signature expiry, and the separate finalization-attestation transcript are governed by the Majik Signature SDK and Phase 3 coordinator contract. MajikTicket defines the purpose/role binding and its own domain-separated ticket transcripts but does not redefine Majik Signature's internal signature transcripts.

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

The Phase 3 coordinator maps the signer allowlist and issuer-selected exact algorithm set to the Majik Signature V2 envelope policy. Explicit and all-of requirements are enforced against the authenticated roster; threshold policy accepts any K distinct signers from the named authenticated N-member group. The V1 wire representation is specified in §9.2.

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

The implemented V1 invariant is that every required signature record, including the separate finalization attestation, has a cryptographic `validUntil` exactly equal to the ticket's `expiresAt`. The coordinator verifies this before finalization, and the V1 serializer/parser reject a record with a different expiry. This conservative rule prevents a signature from expiring during the ticket's promised business validity and does not extend business validity.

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

The envelope and signature-record byte artifacts are delegated to the public Majik Signature V2 `toCBOR()` / `fromCBOR()` APIs. Phase 3 implements envelope policy construction, timestamp/expiry mapping, sealing, and separate authority finalization-attestation creation through public SDK APIs. MJKTIX MUST NOT depend on private Majik Signature internals.

### 7.7 Key rotation and delegation

Ticket-authority key rotation must be authenticated by the previously trusted authority key or an independently trusted organization root. For an event ticket, this includes the event-owner key transition. A new key cannot become trusted merely because a new ticket announces it.

Issuer and staff key enrollment, role changes, and removal must be covered by an authority-authenticated roster / manifest version. Old finalized tickets must remain verifiable under their historical signer snapshot, subject to explicit revocation / compromise policy.

V1 authority manifests, dual-control key transitions, issuer delegations, cumulative revocation snapshots, authority-context updates, and portable trust bundles are implemented and defined in §10.2. The root trust anchor and monotonic manifest checkpoint are deliberately provisioned and retained out of band; a trust bundle never authenticates itself. Authority-key rotation is accepted only through the authenticated manifest chain and the replacement key's proof of possession.

### 7.8 Authority-context updates, event rescheduling, and ticket amendments

A finalized ticket document is immutable. Authority context may change after issuance, but that change MUST be represented by a separate authenticated update record; it MUST NOT be implemented by appending signatures to, replacing the envelope in, or reserializing the original `.mjktix` document.

For an event-entry ticket, the event schedule is authority context maintained by MajikEvent. A postponement or reschedule MUST retain the same permanent `eventId` when it remains the same underlying event. The `eventId` is a UUIDv4 created when the event is created; it is independent of signing keys and does not change when operational signing keys rotate. MajikEvent publishes a signed schedule-amendment record containing at least the event ID, authority ID, monotonically increasing schedule revision, previous revision, previous-record digest, issue time, effective time, and the new schedule fields. The authority signature is mandatory; additional signer requirements follow the authenticated event policy. The amendment chain is append-only and each revision is bound to its predecessor.

An event-entry ticket records the stable event ID and the schedule revision known at issuance in its profile-specific claims. Mutable schedule fields (such as current start time, end time, or venue) belong to the authenticated event context and should not be duplicated as independently authoritative ticket claims. At verification, MajikTicket consumes an authenticated authority-context result through a generic resolver interface. An issuance-time schedule snapshot retained for display or audit must be identified as historical, not as the current schedule. The event-specific record format and scheduling API belong to MajikEvent; MajikTicket MUST NOT import or instantiate MajikEvent. A verifier must report whether the resolved schedule is current, stale, missing, incomplete, or invalid. Offline verification cannot prove that no newer amendment exists unless the verifier has received an appropriately fresh update or trusted checkpoint.

An event schedule update does not modify a ticket's `validity.expiresAt` or any other signed ticket claim. For an event ticket, the ticket expiry should cover the actual permitted admission window and an explicit operational grace period. If a rescheduled event moves beyond the signed expiry, the initial V1 policy is to reject the expired ticket and issue a replacement ticket with a new ticket ID and a signed supersession relationship. The event update alone MUST NOT extend ticket validity.

A future ticket-scoped amendment facility may allow narrowly allow-listed changes such as an expiry extension. Such an amendment MUST be a separate signed document that references the exact base-ticket digest, ticket ID, monotonic amendment sequence, and previous-amendment digest. The original ticket bytes and proof bundle remain unchanged. Its signer policy, allowable fields, effective-time rules, digest-chain validation, and interaction with Majik Signature archival / expiration semantics are deferred to the owning authority-context / amendment phase. Until that work is specified and implemented, ticket-level changes requiring new claims or validity beyond the original expiry use a replacement ticket. No amendment may silently increase usage allowance, change holder binding, or broaden the entitlement. Until that facility is specified and implemented, ticket-level changes requiring new claims or validity beyond the original expiry use a replacement ticket.

A cancellation is a distinct authority-status update. It MUST NOT be represented as a schedule amendment or in-place ticket mutation.

### 7.9 Consumer verification and offline eligibility

A consumer MUST NOT treat successful parsing, document construction, a structurally complete proof bundle, or a valid envelope seal as successful ticket verification.

A conforming MJKTIX V1 consumer verifier MUST:

- Reconstruct the exact canonical V1 ticket payload from the normalized document and registered profile schema and compute the specified SHA3-512 payload digest.
- Resolve the authority independently of keys or identity claims embedded in the ticket.
- Resolve the exact authority roster version and digest pinned by the ticket from authenticated trust data.
- Verify the mandatory authority and issuer signatures and every staff signature required by the frozen policy.
- Enforce distinct signer IDs, key IDs, and key fingerprints, signer role / purpose binding, and the exact authority-selected algorithm set for every record.
- Verify holder acceptance when present and enforce bearer / bound-holder policy. A bound-holder presentation additionally requires an authenticated presenter identity.
- Verify the Majik Signature V2 envelope policy commitment and seal.
- Rebuild and verify the separate authority-signed finalization attestation over the exact sealed envelope and ticket context.
- Evaluate signed issuance time, optional not-before, and mandatory absolute expiry using a trusted verifier clock and explicit bounded skew policy.
- Apply current authenticated ticket status / revocation evidence and disclose its freshness.
- Resolve any ticket-pinned authority context and evaluate profile / caller eligibility when required.
- Preserve a distinct outcome for invalid, ineligible, untrusted, policy-incomplete, revoked, expired, not-yet-valid, and indeterminate state.

A missing or stale roster, status record, authority context, holder identity, or required profile decision MUST NOT be treated as a successful verification. A verifier that cannot establish a required predicate MUST return an indeterminate / non-eligible result.

The core SDK verifier may use injected resolver ports and perform no network access. Each resolver is a trust boundary: its host MUST authenticate roster signatures and key transitions, ticket status / revocation evidence, holder identity, and authority-context predecessor chains against trust provisioned independently of the presented ticket. Resolver output marked authenticated is an assertion by that host integration; the verifier MUST still validate its schema, bounds, ticket bindings, and canonical roster digest.

Verification MUST remain separate from redemption. A valid result establishes authenticity and eligibility at the verification instant; it MUST NOT imply that a single-use or limited-use ticket has not already been consumed.
## 8. JSON representation

JSON is a secondary authoring and inspection form. It may be used for unsigned drafts, diagnostic output, and tooling interoperability, but it is not the normative `.mjktix` file.

JSON object key order has no signature meaning. JSON and CBOR inputs MUST normalize into the same validated typed model and use the same canonical payload builder. The mapper MUST reject accessors, sparse arrays, unsupported prototypes, duplicate logical fields after normalization, unsupported values, and values outside the V1 bounds. Built-in profile validators MUST reject undeclared top-level and nested profile claims; application-defined profiles own their versioned claim schemas.

`MajikHash` uses the SDK canonical JSON form `{ "alg": "hash:...", "hash": "lowercase-hex" }`. `EventId` and `TicketId` use canonical lowercase UUIDv4 strings. Every V1 timestamp, including built-in profile timestamps, uses canonical UTC ISO 8601 with exactly three millisecond digits and a trailing `Z`. Security-relevant numeric fields use bounded safe integers; floating-point and exponent-form numbers are not permitted in V1 profile data, metadata, or extensions.

The JSON document envelope uses the same explicit version tuple as the binary form:

```ts
interface MajikTicketV1JSON {
  format: "MJKTIX";
  protocolVersion: 1;
  containerVersion: 1;
  payload: MajikTicketPayloadV1JSON;
  proofs?: TicketProofBundleV1JSON;
  metadata?: TicketMetadata;
}
```

The `payload` uses the logical field names and shapes defined in §5. Digest values use canonical `MajikHash` JSON. The `proofs` object contains `signatureEnvelope` (Majik Signature V2 envelope JSON), `signerProofs`, `finalizationAttestation` (Majik Signature V2 record JSON), and `finalizationAttestationSigner`. The redundant `envelopeSeal` and `holderAcceptance` in-memory projections are derived from the embedded envelope and are not duplicated in JSON. Optional `metadata` remains display-only and is excluded from the canonical payload transcript.

An unproved JSON document may omit `proofs` and remains an unverified logical document. It is not a finalized ticket and cannot be serialized as a normative `.mjktix` file. JSON inspection output does not establish cryptographic authenticity or trust.

The SDK exposes `MajikTicket.parseJSON(object)`, `MajikTicket.parseJSONText(text)`, and `MajikTicket.serializeJSON(document)`. Use `parseJSONText` for untrusted JSON text: it detects duplicate member names (including escaped aliases) before object materialization and rejects floating-point/exponent numbers, unsupported values, and values outside the V1 limits. Once JSON has already been materialized as a JavaScript object, duplicate member names cannot be recovered; `parseJSON` instead rejects accessors, sparse arrays, unsupported prototypes, cycles, and non-JSON values. `serializeJSON` returns an inspection object; it is not the canonical signing transcript or the binary serialization. The JSON adapter normalizes set-like arrays and optional fields before constructing the shared domain model.


## 9. CBOR and .mjktix representation

### 9.1 Outer document map

A V1 `.mjktix` file is exactly one RFC 8949 core-deterministic CBOR data item. It represents a finalized ticket; unsigned drafts remain authoring values and MUST NOT be serialized as finalized `.mjktix` documents. The outer map has the following keys:

| Key | Field | Type | Required |
|---:|---|---|:---:|
| 0 | `format` | Text string, exactly `MJKTIX` | Yes |
| 1 | `protocolVersion` | Unsigned integer, exactly `1` | Yes |
| 2 | `containerVersion` | Unsigned integer, exactly `1` | Yes |
| 3 | `payload` | Map defined in §9.2 | Yes |
| 4 | `proofs` | Map defined in §9.4 | Yes |
| 5 | `metadata` | Bounded text-keyed map | No |

No ZIP wrapper, archive directory, JSON prefix, custom preamble, padding, or trailing item is permitted. Unknown outer keys are rejected. The format marker and every version field are required; no missing version is inferred from another field.

### 9.2 Authenticated payload map

The payload map uses these fixed unsigned-integer keys:

| Key | Field | Type | Required |
|---:|---|---|:---:|
| 0 | `schema` | Text string, exactly `MJKTIX-PAYLOAD` | Yes |
| 1 | `schemaVersion` | Unsigned integer, exactly `1` | Yes |
| 2 | `ticketId` | 16-byte byte string | Yes |
| 3 | `authorityId` | Bounded text string | Yes |
| 4 | `issuerId` | Bounded text string | Yes |
| 5 | `profile` | Fixed map `{0: id, 1: version, 2: critical}` | Yes |
| 6 | `validity` | Fixed map `{0: issuedAt, 1: notBefore?, 2: expiresAt}` | Yes |
| 7 | `usage` | Fixed map `{0: mode, 1: maxRedemptions?}` | Yes |
| 8 | `signingPolicy` | Fixed map defined below | Yes |
| 9 | `holderPolicy` | Fixed map defined below | Yes |
| 10 | `profileData` | Profile-validated text-keyed map | Yes |
| 11 | `extensions` | Array of extension maps; empty array when absent | Yes |
| 12 | `transferPolicy` | Fixed map defined below | Yes |
| 13 | `authorityContext` | Fixed map defined below | No |
| 14 | `supersedes` | Fixed map defined below | No |

Every sub-map rejects unknown integer keys. Optional values are omitted rather than encoded as `null`. The exact mode discriminator determines which other keys are permitted.

The `profile` map uses keys 0=`id` (text), 1=`version` (positive unsigned integer), and 2=`critical` (boolean). The authoring default for `critical` is `true` and is materialized in the wire map.

The `validity` map uses 0=`issuedAt`, 1=`notBefore` (optional), and 2=`expiresAt`. The `usage` map uses 0=`mode` (`single`, `limited`, or `unlimited`) and, only for `limited`, key 1=`maxRedemptions` (positive safe integer).

The `signingPolicy` map uses:
- 0=`authoritySignerId` (text)
- 1=`issuerSignerId` (text)
- 2=`authorityKeyId` (text)
- 3=`issuerKeyId` (text)
- 4=`rosterVersion` (text)
- 5=`rosterDigest` (MajikHash CBOR map)
- 6=`requiredAlgorithms` (non-empty unique text array, sorted by UTF-8 bytes)
- 7=`staff` (mode-discriminated fixed map)

The nested `staff` map uses 0=`mode`. `none` has no further fields. `explicit` uses key 1=`requiredSignerIds` (non-empty unique sorted text array). `all-of` uses key 1=`groupId` and key 2=`rosterVersion`. `threshold` uses keys 1=`groupId`, 2=`rosterVersion`, and 3=`requiredCount` (positive safe integer). The policy validator enforces signer-ID and key-ID separation; wire mapping does not relax it.

The `holderPolicy` map uses 0=`mode` and 1=`acceptance`. For `bearer`, acceptance is exactly `none` and no further fields are allowed. For `bound`, key 2=`holderRef` (text) and key 3=`publicKeyFingerprint` (Base64 text `MajikKeyFingerprint`) are required; acceptance is `optional` or `required`. The fingerprint is the Majik Key SHA-256 X25519 identity fingerprint, not a `MajikHash` digest map.

The `profileData` map is validated by the selected profile version. Its text keys are ordered by bytewise lexicographic order of their deterministic CBOR encodings, as specified in RFC 8949 §4.2.1. For the built-in `event-entry` profile at descriptor version 1, `eventId` is encoded as a 16-byte UUID byte string; the JSON authoring representation remains the canonical lowercase UUIDv4 string. Entitlement access and inclusion maps use the generic bounded deterministic-CBOR value mapping. Nested profile maps follow the same deterministic ordering and value restrictions.

Each `extensions` array entry is normalized by UTF-8 `namespace`, then UTF-8 `name`; duplicate `(namespace, name)` pairs are rejected. For extension version 1 (implicit or explicit), the V1 fixed map remains byte-compatible: 0=`namespace` (text), 1=`name` (text), 2=`critical` (boolean), and 3=`value` (bounded JSON-compatible CBOR value). For extension versions greater than 1, key 3 is the positive `version` and key 4 is the bounded `value`. Parsers accept the legacy four-key V1 map and the explicit five-key versioned map; an absent key 3 version is interpreted only as V1.

The `transferPolicy` map uses 0=`mode`. `non-transferable` has no further fields. `transferable` uses key 1=`requiresHolderAcceptance` (boolean) and optional key 2=`maxTransfers` (positive safe integer).

The `authorityContext` map uses 0=`authorityId`, 1=`profile` (the profile map), 2=`revision` (positive safe integer), and optional 3=`digest` (MajikHash CBOR map). The `supersedes` map uses 0=`ticketId` (16-byte UUID), 1=`documentDigest` (MajikHash CBOR map), and optional 2=`reason` (bounded text).

### 9.3 Deterministic encoding profile

The V1 CBOR profile uses RFC 8949 core deterministic encoding with these restrictions:

- Definite-length byte strings, text strings, arrays, and maps only.
- Shortest-form unsigned and negative integer encodings.
- Fixed-schema maps use the integer keys in the order assigned above. All fixed map keys are below 24, so their deterministic key order is ascending numeric order.
- The keys in every map are sorted by bytewise lexicographic order of their deterministic CBOR encodings, as specified in RFC 8949 §4.2.1. Length-first map-key ordering from §4.2.3 is not used.
- Duplicate map keys are rejected while decoding, before insertion into a JavaScript `Map` or object.
- Text is strict UTF-8. Unpaired UTF-16 surrogates are rejected on encoding. No Unicode normalization is performed.
- Tags, floating-point values, `undefined`, break codes, and unsupported simple values are rejected.
- Integer values entering the JSON-compatible model must be safe integers. Negative integers are allowed only where the selected field schema permits them.
- Arrays retain semantic order except where this specification explicitly defines a normalized set order.
- Parsers MUST reject non-deterministic representations instead of decoding and silently normalizing them.
- Exactly one complete data item is accepted; trailing bytes and concatenated CBOR items are rejected.

### 9.4 Proof map and Majik Signature artifact boundary

The proof map has these fixed integer keys:

| Key | Field | Type | Required |
|---:|---|---|:---:|
| 0 | `signatureEnvelope` | CBOR byte string containing one raw Majik Signature V2 envelope CBOR document | Yes |
| 1 | `signerProofs` | Array of MajikTicket signer-proof reference maps | Yes |
| 2 | `finalizationAttestation` | CBOR byte string containing one raw Majik Signature V2 signature-record CBOR document | Yes |
| 3 | `finalizationAttestationSigner` | Fixed signer-reference map | Yes |

Each signer-proof reference map uses 0=`signerId` (text, MajikTicket's authority-scoped actor identity), 1=`keyId` (text, authority-manifest key-entry identity), 2=`keyFingerprint` (Base64 text `MajikKeyFingerprint` matching the V2 record's `signerId`), 3=`role` (`authority`, `issuer`, `staff`, or `holder`), 4=`purpose` (the exact MajikTicket signature-purpose value), and 5=`algorithms` (a non-empty unique sorted text array). These three identifiers are distinct and MUST NOT be substituted for one another. The finalization-attestation signer map uses 0=`signerId`, 1=`keyId`, 2=`keyFingerprint`, and 3=`algorithms`; its fingerprint MUST equal the authority-role proof reference fingerprint.

The inner CBOR byte strings are produced and parsed only with public APIs from the pinned `@majikah/majik-signature` V2 envelope and signature-record models. MajikTicket MUST NOT duplicate their schemas or reinterpret their keys, public-key descriptors, signatures, seal, or policy internals.

The V2 envelope carries its seal and signer records. The top-level proof map therefore does not duplicate an `envelopeSeal` object or a separate holder-acceptance object. Holder acceptance, when required, is represented by the holder-purpose signer record in the envelope and the matching signer-proof reference; its key fingerprint MUST equal `holderPolicy.publicKeyFingerprint`. The separate finalization-attestation record remains outside the envelope because it authenticates the exact sealed envelope. The V1 mapper MUST establish a one-to-one match between signer references and envelope records using `keyFingerprint`, and validate the application signer ID, manifest key ID, role, purpose, and exact algorithms without conflating these identifiers. The finalization attestation's record fingerprint MUST match the authority-role proof. These cryptographic checks are performed by the MJKTIX V1 consumer verifier using the authenticated authority and signer inputs described above.

The envelope's byte string contains exactly the raw CBOR bytes returned by the Majik Signature public V2 envelope serializer. It does not contain `.mjksig` magic bytes or a second container header. The finalization-attestation byte string contains the raw CBOR bytes returned by the public V2 signature-record serializer.

### 9.5 MajikHash representation

Every digest map uses the exact public `MajikHash` CBOR representation: text key `alg` carrying the fully namespaced algorithm identifier, and text key `hash` carrying a native CBOR byte string. The algorithm identifier is mandatory. For V1 ticket digest fields it MUST be `hash:sha3-512`. Hash length MUST NOT be used to infer or replace the algorithm. The canonical JSON representation remains lowercase hexadecimal as defined in §8.

### 9.6 Timestamps and UUIDs

V1 timestamps are exactly UTC strings in the form `YYYY-MM-DDTHH:mm:ss.sssZ`, matching canonical `Date.prototype.toISOString()` output. Parsers reject offset timestamps, local timestamps, missing milliseconds, invalid calendar values, and values whose parsed instant does not re-serialize to the identical string.

UUID fields are validated as canonical lowercase UUIDv4 values at the JSON boundary and encoded as 16-byte CBOR byte strings in RFC 9562 octet order. No mixed-endian UUID conversion is permitted. The event-entry profile's `profileData.eventId` uses the same mapping.

`EventId` and `TicketId` are distinct UUIDv4 identifiers and MUST be generated using a cryptographically secure random source. `TicketId` is generated when a draft is created, before signing, and remains unchanged through parsing, serialization, issuance, and redemption. A replacement ticket receives a new `TicketId`; where applicable, its relationship to the predecessor is authenticated through the supersession reference. `EventId` identifies one event occurrence, is independent of `authorityId` and operational signing keys, and remains stable across ordinary schedule amendments and key rotation. MajikEvent owns event-ID creation and persistence; MajikTicket validates and authenticates the supplied event ID but does not own the event store or lifecycle.

### 9.7 Parsing and version dispatch

A parser MUST:
1. Check the complete byte length against the hard file ceiling before decoding.
2. Traverse the CBOR item with depth, item-count, collection-count, and string/byte-string budgets.
3. Reject malformed UTF-8, non-shortest encodings, indefinite lengths, tags, floats, duplicate map keys, and trailing bytes.
4. Read only the outer format and version discriminator fields needed to select a handler.
5. Dispatch to exactly one `(format, protocolVersion, containerVersion)` handler.
6. Validate the complete payload, proof-reference, profile, and extension schemas.
7. Parse the inner Majik Signature artifacts through their public version-specific SDK parsers.
8. Return an immutable parsed document in the unverified state.

Unknown versions and unsupported critical profiles/extensions fail closed. A failed V1 parse MUST NOT fall back to another protocol version or another decoder mode.

### 9.8 Hard parser ceilings

The following values are hard V1 protocol ceilings. Applications may set lower limits but MUST NOT raise them:

| Resource | Maximum |
|---|---:|
| Complete `.mjktix` document | 4,194,304 bytes |
| CBOR nesting depth | 16 |
| Total CBOR items, including map keys | 16,384 |
| Entries in an individual map or array | 256 |
| UTF-8 text string | 16,384 bytes |
| General byte string | 1,048,576 bytes |
| Majik Signature envelope byte string | 2,097,152 bytes |
| Finalization-attestation byte string | 262,144 bytes |
| Encoded `profileData` map | 1,048,576 bytes |
| Encoded `metadata` map | 65,536 bytes |
| Ticket extensions | 64 |
| Signer-proof references | 128 |
| Required algorithms per signer | 8 |

The parser MUST check declared lengths against both the remaining input and the applicable ceiling before allocation. It MUST enforce depth and aggregate item budgets during traversal. Oversized input must be rejected before invoking cryptographic operations.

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

The redeemer additionally requires a durable redemption store and a configured local receipt signer. The store atomically resolves a prior redemption ID, checks the signed validity window for new uses, allocates the ordinal, enforces the usage allowance, and persists the signed receipt before reporting success. A stateless verifier must never claim that a ticket is unused merely because its signatures are valid.

### 10.1 MJKTIX V1 redemption receipt

A redemption receipt is a separate deterministic-CBOR object. It is not embedded into or appended to the immutable `.mjktix` ticket. The receipt outer map contains: key 0 `MJKTIX-REDEMPTION-RECEIPT`, key 1 version `1`, key 2 the payload map, and key 3 the Majik Signature V2 record encoded as CBOR bytes.

The payload map uses the following fixed integer keys:

| Key | Field | Meaning |
|---:|---|---|
| 0 | `schema` | `MJKTIX-REDEMPTION-RECEIPT` |
| 1 | `version` | `1` |
| 2 | `authorityId` | Ticket authority principal |
| 3 | `ticketId` | Exact ticket UUIDv4 |
| 4 | `ticketDigest` | Canonical SHA3-512 digest of the signed V1 ticket payload |
| 5 | `redemptionId` | Stable UUIDv4 for this logical redemption attempt |
| 6 | `verifierId` | Stable scanner / verifier identity |
| 7 | `ordinal` | One-based ordinal allocated by the atomic store |
| 8 | `redeemedAt` | Canonical UTC timestamp for the persisted attempt |
| 9 | `usage` | Exact signed `single`, `limited`, or `unlimited` usage policy |
| 10 | `signer` | Receipt signer's identity, key ID, Majik Key fingerprint, and sorted exact algorithm set |
| 11 | `validity` | Exact signed `issuedAt`, optional `notBefore`, and `expiresAt` snapshot |

The nested `ticketDigest` map uses text keys `alg` and `hash`; `hash` is a native CBOR byte string. The nested usage map uses key 0 for mode and key 1 for `maxRedemptions` only when mode is `limited`. The signer map uses keys 0–3 for `signerId`, `keyId`, `keyFingerprint`, and the sorted algorithm list. The validity map uses keys 0–2 for `issuedAt`, `notBefore` (or CBOR null), and `expiresAt`.

The signature input is the UTF-8 domain separator `MajikTicket/MJKTIX/V1/redemption-receipt` followed by a zero byte and the deterministic-CBOR encoding of the payload map. The Majik Signature V2 record MUST use SHA3-512, content type `application/vnd.majikah.mjktix; purpose=ticket-redemption-receipt`, timestamp exactly equal to `redeemedAt`, no `validUntil`, and the exact algorithm set declared by the receipt signer.

The receipt signer is the configured verifier / redemption operator, not a required ticket-authority countersignature. A valid receipt signature proves that the configured signer signed these claims; it does not independently prove that the scanner executed a correct verifier or that its local ledger was not rolled back. Consumers MUST authenticate receipt signers using independently provisioned trust. Receipt import MUST additionally bind the receipt's ticket digest, validity, and usage to the originating finalized ticket. An exact duplicate import is idempotent; conflicting content for the same redemption identity MUST be surfaced. Import into an individual file ledger is sequential by ticket ordinal. V1 also defines receipt-history reconciliation and a transport-neutral synchronization service (§12), but neither service supplies global atomicity or makes disconnected concurrent redemptions mutually exclusive.


### 10.2 V1 authority-control records and trust bundles

Authority control data is separate from the immutable `.mjktix` ticket. V1 defines deterministic-CBOR records for authority manifests, authority-key transitions, ticket-status snapshots, authority-context snapshots, and a portable trust bundle. The signatures use Majik Signature V2 records through the public SDK APIs; MJKTIX does not redefine that signature-record schema.

The following exact UTF-8 domain separators, each followed by one zero byte, are used for the signed payload transcripts:

| Record | Domain separator |
|---|---|
| Authority manifest | `MajikTicket/MJKTIX/V1/authority-manifest\0` |
| Authority key transition proof | `MajikTicket/MJKTIX/V1/authority-key-transition\0` |
| Ticket status update | `MajikTicket/MJKTIX/V1/ticket-status-update\0` |
| Authority-context update | `MajikTicket/MJKTIX/V1/authority-context-update\0` |
| Trust-bundle framing | `MajikTicket/MJKTIX/V1/authority-trust-bundle\0` |

A signed authority manifest is a deterministic-CBOR map with key 0=`payload` and key 1=`signature`. Its payload is a fixed integer-key map: 0=`MJKTIX-AUTHORITY-MANIFEST`, 1=version `1`, 2=`authorityId`, 3=positive `revision`, 4=optional previous manifest digest (CBOR null when absent), 5=`issuedAt`, 6=`validUntil`, 7=active authority signer, 8=authenticated signer roster, 9=issuer delegation array, 10=exact HTTPS metadata-origin allowlist, 11=freshness/retention policy, 12=optional key-transition map, and 13=the active authority identity descriptor. Issuer delegations are normalized by issuer ID; metadata origins are sorted. The active manifest signer MUST be an authority signer present in the roster. Later manifest revisions MUST link to the digest of the exact preceding signed manifest.

The optional key-transition map uses 0=`nextSigner`, 1=`effectiveAt`, 2=`proofOfPossession`, and 3=`nextAuthority`. Its proof transcript binds the authority ID, replacement signer, effective time, preceding manifest revision, and replacement authority identity. The replacement authority signer MUST be distinct, enrolled in the authorizing roster, and prove possession of the corresponding key. The transition is not trusted merely because the manifest names it; the trust service validates the transition against the prior trusted authority and the signed effective time.

A signed ticket-status update is a map with key 0=`payload` and key 1=`signature`. The payload uses 0=`MJKTIX-TICKET-STATUS`, 1=version `1`, 2=`authorityId`, 3=positive `revision`, 4=optional previous update digest (null when absent), 5=`issuedAt`, 6=`validUntil`, 7=authority signer, and 8=cumulative revocation array. Each revocation entry uses 0=`ticketId`, 1=`revokedAt`, and 2=optional bounded reason (null when absent). Revocation is terminal and later snapshots MUST retain all previous revoked entries.

A signed authority-context update is a map with key 0=`payload` and key 1=`signature`. The payload uses 0=`MJKTIX-AUTHORITY-CONTEXT`, 1=version `1`, 2=`authorityId`, 3=profile ID, 4=profile version, 5=positive `revision`, 6=optional previous update digest (null when absent), 7=`issuedAt`, 8=`effectiveAt`, 9=`validUntil`, 10=authority signer, 11=`active` or `cancelled`, and 12=the bounded JSON-compatible profile-context payload. Context records are append-only; cancellation is a context state and is distinct from ticket revocation.

A portable authority trust bundle is the trust-bundle domain separator followed by deterministic-CBOR map 0=`MJKTIX-AUTHORITY-TRUST-BUNDLE`, 1=version `1`, 2=`authorityId`, 3=ordered signed manifest array, 4=ordered signed status-update array, and 5=ordered signed context-update array. The trust anchor, initial manifest pin, and rollback checkpoint are not included in the bundle. An operator MUST provision the root signer/authority identity independently, verify the entire manifest and update chains, and retain the monotonic checkpoint separately from replaceable bundle storage. Parsing a bundle establishes structural validity only; it does not authenticate the bundle.

The authority record serializers reject unsupported schemas, unknown fixed keys, non-canonical encodings, broken predecessor chains, invalid signatures, stale records, and rollback/fork conditions when evaluated by `AuthorityTrustService`. V1 parser ceilings for the bundle are bounded independently from ticket-file ceilings; implementations MUST reject a bundle exceeding its own 4 MiB hard size ceiling or record-count limits before trust evaluation.
## 11. Bounded input and parser hardening

The V1 hard ceilings are defined normatively in §9.8. Applications may choose lower limits but MUST NOT raise those protocol limits.

The parser checks the complete document size before decoding. It checks declared byte/text lengths against both the remaining input and the applicable ceiling before allocation. It enforces depth and aggregate item budgets during traversal, detects duplicate map keys before object materialization, and rejects indefinite-length and non-deterministic encodings, unsupported values, malformed UTF-8, and trailing data.

Oversized, malformed, ambiguous, or deeply nested documents fail before invoking cryptographic verification. Profile validators may impose stricter profile-specific bounds.

## 12. Validity, redemption, revocation, and offline use

A valid ticket may be expired, not-yet-valid, revoked, or already consumed. Verification and redemption results must preserve these distinctions.

Redemption state is external to the immutable ticket. A local ledger can coordinate use across the devices that share it. Independent disconnected devices cannot enforce a single global allowance.

Revocation and cancellation require authenticated status records or lists. An offline verifier can only apply the status data it has received; it must expose freshness and cannot infer that the latest status is known.

The V1 receipt format and local file-ledger semantics are specified in §10.1. The SDK also implements `reconcileRedemptionReceipts` and `RedemptionSyncService`: they verify receipt signatures and ticket bindings, collapse byte-identical duplicates, detect ID/ordinal/digest/usage/validity conflicts, and exchange bounded receipt batches through an injected transport. A transport adapter MUST authenticate its peer, protect the channel, authorize the requested authorities, and validate remote responses. These mechanisms reconcile already-committed receipt histories; they do not provide a globally atomic redemption service, distributed consensus, or exactly-once admission across disconnected scanners. Two disconnected stores may independently accept the same ticket use and later report an ordinal conflict.

The V1 usage counter is ticket-wide. Event date/session allowlists and inclusion redemption schedules are authenticated claims for eligibility and application policy; the generic V1 redemption store does not maintain separate consumed counters for each date, session, or inclusion. Applications requiring one-use-per-date, one-use-per-session, or item-level quotas MUST enforce those rules in their own atomic transaction model.

## 13. Extensions and unknown fields

Extensions are namespaced and carry a criticality flag. Unknown critical extensions fail closed. Unknown non-critical extensions may be preserved only when their bounds, encoding, and canonical signed representation are unambiguous.

Extensions contain public data only. They cannot contain private keys, seeds, mnemonics, passphrases, reusable secrets, or unbounded opaque structures. The SDK rejects high-confidence secret-bearing property names in generic extension, profile-data, and metadata objects, but does not inspect arbitrary text values for secret content.

The core protocol owns common invariants. A profile or extension cannot override authority signature, issuer signature, exact algorithm policy, expiry, secret exclusion, or immutable usage claims.

## 14. Versioning and compatibility

The following versions are independent and MUST be checked explicitly:
- MJKTIX protocol version.
- Payload schema version.
- Container version.
- Ticket profile version.
- Majik Signature envelope / protocol version.

For V1, the outer format marker, protocol version, and container version are all mandatory. The payload carries its own schema identifier and schema version; the selected profile carries its own identifier and version. Majik Signature V2 artifacts are parsed only by the exact V2 public SDK parser.

Unknown fixed map keys are rejected. Adding or changing a fixed payload field requires a new payload schema version. Changing the outer container framing or its interpretation requires a new container version. Changes to protocol security semantics, mandatory roles, canonicalization, proof purpose, algorithm semantics, expiry semantics, or redemption meaning require a reviewed protocol-version decision. A profile-specific claim change must use an explicit profile version.

No version may be inferred from an absent field, key length, decoder behavior, or a failed attempt to parse another version. Every parser uses strict version dispatch. No downgrade or cross-version retry is allowed. Legacy support must be explicit and isolated.

## 15. V1 conformance and adversarial test coverage

The reference implementation's V1 regression vectors and executable conformance tests are maintained with the source. The primary coverage is:

| Requirement | Reference tests |
|---|---|
| Canonical payload, digest transcript, metadata exclusion, fixed CBOR mapping, exact version dispatch | `test/protocol/v1/wire.test.ts`, `test/cbor/portable-conformance.test.ts`, `test/protocol/root-orchestrator.test.ts` |
| Deterministic CBOR shortest forms, map ordering, duplicate keys, malformed UTF-8, hard ceilings, and malformed-input mutations | `test/cbor/deterministic-cbor.test.ts` |
| Event-entry@1 date/session/party/seat/inclusion entitlement schema and wire encoding | `test/domain/event-entry-entitlements.test.ts`, `test/protocol/v1/event-entry-entitlements-wire.test.ts` |
| Authority/issuer/staff/holder signatures, threshold policy, issuance sessions, and replacement-ticket linkage | `test/services/issuance-coordinator.test.ts`, `test/e2e/ticket-lifecycle.test.ts`, `test/e2e/ticket-isolation.test.ts` |
| Authority root pinning, manifest/key transition chain, delegation, status/context freshness, rollback, and fork rejection | `test/services/authority-trust-service.test.ts`, `test/protocol/v1/authority-records.test.ts` |
| Atomic use allocation, exact retry, receipt import, ledger corruption, lock handling, and rollback checkpoints | `test/services/redeemer.test.ts`, `test/adapters/file-redemption-store.test.ts` |
| Receipt merge conflicts, duplicate collapse, trust/binding rejection, and transport synchronization | `test/services/redemption-reconciliation.test.ts`, `test/services/redemption-sync.test.ts` |
| Strict JSON/object validation, secret-field denylist, accessors, prototypes, cycles, and seeded adversarial input | `test/validation/untrusted-input.test.ts`, `test/fuzzing/seeded-input-campaign.test.ts` |
| Metadata HTTPS DNS pinning, address filtering, TLS identity, redirects, proxy bypass, abort, and streamed-size enforcement | `test/node/metadata-refresh-provider.test.ts`, `test/integration/node-metadata-refresh-provider.integration.test.ts` |
| Published package export map, runtime importability, binary aliases, Node engine metadata, and package contents | `scripts/verify-package-exports.mjs` and `npm pack --dry-run` |

The CI matrix runs the full unit, integration, type-check, build, package-export, and pack validation gates on the declared Node.js minimum (`22.12.0`) and Node.js `24.x`. These tests are implementation regression and conformance evidence; they are not a claim that an independent third-party implementation has completed interoperability testing.

## 16. Deferred capabilities and explicit V1 boundaries

The following capabilities are intentionally outside the MJKTIX V1.0.0 contract. Their absence does not make the defined V1 ticket, authority-record, verification, or local-redemption behavior ambiguous:

1. **Ticket-scoped amendments.** V1 tickets are immutable. Changes requiring new claims or validity beyond the signed expiry use a new ticket ID and an authenticated supersession reference. A separate append-only ticket-amendment protocol is deferred.
2. **Scoped consumption counters.** V1 supports signed event date/session access and inclusion redemption schedules as claims, but the generic redemption receipt and ledger track only the ticket-wide usage allowance. Per-date, per-session, per-inclusion and item-inventory consumption belongs to an application-owned atomic transaction model.
3. **Global/distributed redemption guarantees.** The SDK supplies a local file ledger, receipt-history reconciliation, and a transport-neutral sync service. It does not provide a hosted coordination service, distributed consensus, global atomicity, or exactly-once admission for disconnected scanners.
4. **Production synchronization transports.** Network/cloud transports, peer authentication, authorization, durable cursors, conflict operations and service availability are supplied by the application. The SDK's transport port does not authenticate a remote peer by itself.
5. **Transport presentation profiles.** QR, barcode, NFC, wallet pass and device-to-device presentation encodings are not defined by the V1 `.mjktix` container.
6. **Event-domain schedule records.** Event creation, stable EventId lifecycle and event-specific schedule amendment formats are owned by MajikEvent or another application. The generic authority-context update carries profile context but does not define an event platform's full domain model.
7. **Independent interoperability validation.** The repository includes deterministic byte vectors and a multi-version Node.js implementation test matrix. Independent third-party implementation testing and a separately published cross-language vector package remain future interoperability work.

No future field may be assigned an implicit interpretation. An incompatible change to V1 fixed schemas, signed transcripts, proof semantics, parser ceilings, or redemption meaning requires an explicit versioning decision and the corresponding compatibility review.

The normative distinctions between UUID identifiers, authority/key/signer identifiers, `MajikKeyFingerprint`, and `MajikHash` are defined in §§5.1, 7.8, 9.5, and 9.6. `MajikKeyFingerprint` is the Base64 SHA-256 fingerprint of a MajikKey account's X25519 public key; it is not a `MajikHash` content digest.
