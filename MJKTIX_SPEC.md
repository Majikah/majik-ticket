# MJKTIX — MajikTicket Document and Container Specification

**File extension:** .mjktix  
**Format identifier:** MJKTIX  
**Proposed media type:** application/vnd.majikah.mjktix (proposal only; registration not asserted)  
**Specification version:** 0.3 (V1 wire-contract candidate)  
**Proposed current protocol:** MJKTIX V1  
**Proposed payload schema:** 1  
**Proposed container version:** 1  
**Status:** Phase 2 implementation candidate. The V1 logical schema, deterministic-CBOR codec, binary mapper/dispatcher, JSON normalization, and initial conformance vectors are implemented in the SDK branch for maintainer validation. The full per-profile/policy golden-vector matrix and cryptographic issuance/verification are not complete. Do not claim full MJKTIX V1 conformance until the specification is frozen and the complete conformance suite passes.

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
  metadata?: TicketMetadata; // bounded general display-only data; never authenticated
  eventMetadata?: EventMetadata<TCustom>; // typed event display data; never authenticated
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

## 5. MJKTIX V1 payload schema

The logical payload is the Phase 1 ticket-document model expressed as a versioned V1 wire schema. The `metadata` field is deliberately outside this payload and is not signed.

~~~ts
type JsonValue = null | boolean | number | string | JsonValue[] | { [key: string]: JsonValue };

interface TicketExtensionV1 {
  namespace: string;
  name: string;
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

### 5.1 Ticket authority and issuer

`authorityId` and `issuerId` are opaque, bounded principal identifiers, not key IDs or signer IDs. The mandatory authority and issuer signer identities remain separate values in the authenticated signing policy. A verifier resolves the authority trust anchor independently; data embedded in the ticket is never its own trust anchor.

### 5.2 Signer policy

Authority and issuer signer IDs and key IDs MUST be distinct. The exact supported algorithm identifiers are required, unique, and serialized in ascending UTF-8 byte order. The staff policy has exactly one of the `none`, `explicit`, `all-of`, or `threshold` shapes. Explicit signer IDs are unique and sorted. Group policies carry the referenced roster version; they do not embed a new authority-manifest format in MJKTIX V1.

### 5.3 Holder and transfer policy

Bearer tickets use `mode: bearer` and `acceptance: none`. Bound tickets carry an opaque holder reference, an algorithm-tagged public-key fingerprint, and optional or required acceptance. Transfer policy is separate from holder binding and is immutable once signed. The proof-of-possession and acceptance collection workflow remains Phase 3/4 work.

### 5.4 Extensions and metadata

Extensions are an ordered-on-wire array normalized by `(namespace, name)`, with duplicate pairs rejected. Each extension has a namespace, name, criticality flag, and bounded public JSON value. Unknown critical extensions fail closed. Unknown non-critical extensions may be preserved only when their bounded representation is unambiguous.


Top-level metadata is optional display/inspection information only. It is not part of the signed payload, not a source of authority or eligibility claims, and not included in the ticket document digest. Applications MUST NOT display it as authenticated issuer data unless they separately authenticate it.

The typed eventMetadata API property is carried inside the existing outer metadata map under the reserved text key eventMetadata; this does not add a new outer-document key or a new payload field. Other general metadata keys remain available, but eventMetadata is reserved and MUST NOT be supplied as an ordinary general-metadata key. JSON inspection uses a sibling eventMetadata property and normalizes to the same domain model.

The planned TypeScript shape is:

~~~ts
interface EventMetadata<
  TCustom extends Readonly<Record<string, JsonValue>> = Readonly<Record<string, JsonValue>>
> {
  name: string;
  /** Canonical UTC ISO 8601 timestamp with millisecond precision and trailing Z. */
  startsAt: string;
  endsAt?: string;
  doorsOpenAt?: string;
  /** Optional IANA time-zone identifier for localized display. */
  timeZone?: string;
  description?: string;
  organizerName?: string;
  /** #RRGGBB */
  color?: string;
  price?: MajikMoney;
  venue?: {
    name?: string;
    address: {
      /** ISO 3166-1 alpha-2 country code. */
      countryCode: string;
      city: string;
      streetAddress?: string;
      area?: string;
      /** State, province, or equivalent first-level region. */
      region?: string;
      postalCode?: string;
    };
  };
  /** A URL string, or inline image bytes. JSON represents inline bytes as Base64. */
  image?: string | {
    encoding: "binary";
    mediaType: string;
    data: Uint8Array;
    alt?: string;
  };
  /** Per-ticket display label such as General Admission, VIP, or Table 8. */
  admissionLabel?: string;
  /** Public event website; not the machine-readable refresh endpoint. */
  websiteUrl?: string;
  /** Optional machine-readable metadata endpoint; never fetched by core operations. */
  metadataSourceUrl?: string;
  /** Application-defined, JSON-compatible fields with a caller-supplied type. */
  custom?: TCustom;
}

type EventMetadataJSON<TCustom extends Readonly<Record<string, JsonValue>>> =
  Omit<EventMetadata<TCustom>, "price" | "image"> & {
    price?: MajikMoneyJSON; // amount is a minor-unit decimal string
    image?: string | {
      encoding: "base64";
      mediaType: string;
      data: string;
      alt?: string;
    };
  };
~~~

TCustom is a typed extension point; consumers may also extend the interface structurally. Event-specific seat, section, row, or gate claims that affect admission SHOULD remain in the ticket profile's authenticated profileData. admissionLabel is only a display hint and MUST NOT override those claims.

A price is represented in memory by MajikMoney. Its portable representation uses a decimal integer string in minor units and an ISO 4217 currency code; JSON uses the same string amount and currency code. Inline images are CBOR byte strings and are Base64-encoded in JSON. Image and website URL strings MUST be absolute HTTPS URLs. Proposed V1 bounds are 256 KiB per inline image and 512 KiB for the complete metadata map; the implementation and conformance tests must enforce the final accepted limits.

metadataSourceUrl identifies a machine-readable endpoint distinct from websiteUrl. It is a caller-controlled refresh hint, not a trust anchor. Core parsing, serialization, and verification MUST NOT perform network requests. Refresh is explicit and belongs to an application adapter with HTTPS/redirect/response-size/origin controls. If refresh is unset or fails, applications retain and display the locally stored metadata. Fetched metadata remains unauthenticated unless a separate authentication mechanism is applied.

Because all event metadata is unauthenticated, applications MUST NOT use it to determine ticket validity, event authority, seat entitlement, signature status, or redemption eligibility. The authoritative schedule and admission claims remain in their authenticated protocol/profile or authority-context records. Metadata updates MUST preserve the canonical payload bytes, payload digest, proof bundle, and document digest.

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

Signature purposes, Majik Signature envelope canonicalization, envelope policy hashing, seal semantics, signature expiry, and the separate finalization-attestation transcript are governed by the Majik Signature SDK and Phase 3 adapter contract. MJKTIX does not redefine those internal signature transcripts.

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

The signer-allowlist / threshold policy must be mapped to the Majik Signature V2 envelope contract by the Phase 3 adapter. The V1 wire representation of the ticket policy is specified in §9.2; cryptographic enforcement remains a Phase 3/4 responsibility.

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

The envelope and signature-record byte artifacts are delegated to the public Majik Signature V2 `toCBOR()` / `fromCBOR()` APIs. Envelope policy construction, signature-expiry semantics, timestamp mapping, and finalization-attestation creation remain Phase 3 adapter requirements. MJKTIX MUST NOT depend on private Majik Signature internals.

### 7.7 Key rotation and delegation

Ticket-authority key rotation must be authenticated by the previously trusted authority key or an independently trusted organization root. For an event ticket, this includes the event-owner key transition. A new key cannot become trusted merely because a new ticket announces it.

Issuer and staff key enrollment, role changes, and removal must be covered by an authority-authenticated roster / manifest version. Old finalized tickets must remain verifiable under their historical signer snapshot, subject to explicit revocation / compromise policy.

The authority-manifest and key-transition representation is not finalized in this draft.

### 7.8 Authority-context updates, event rescheduling, and ticket amendments

A finalized ticket document is immutable. Authority context may change after issuance, but that change MUST be represented by a separate authenticated update record; it MUST NOT be implemented by appending signatures to, replacing the envelope in, or reserializing the original `.mjktix` document.

For an event-entry ticket, the event schedule is authority context maintained by MajikEvent. A postponement or reschedule MUST retain the same permanent `eventId` when it remains the same underlying event. The `eventId` is a UUIDv4 created when the event is created; it is independent of signing keys and does not change when operational signing keys rotate. MajikEvent publishes a signed schedule-amendment record containing at least the event ID, authority ID, monotonically increasing schedule revision, previous revision, previous-record digest, issue time, effective time, and the new schedule fields. The authority signature is mandatory; additional signer requirements follow the authenticated event policy. The amendment chain is append-only and each revision is bound to its predecessor.

An event-entry ticket records the stable event ID and the schedule revision known at issuance in its profile-specific claims. Mutable schedule fields (such as current start time, end time, or venue) belong to the authenticated event context and should not be duplicated as independently authoritative ticket claims. At verification, MajikTicket consumes an authenticated authority-context result through a generic resolver interface. An issuance-time schedule snapshot retained for display or audit must be identified as historical, not as the current schedule. The event-specific record format and scheduling API belong to MajikEvent; MajikTicket MUST NOT import or instantiate MajikEvent. A verifier must report whether the resolved schedule is current, stale, missing, incomplete, or invalid. Offline verification cannot prove that no newer amendment exists unless the verifier has received an appropriately fresh update or trusted checkpoint.

An event schedule update does not modify a ticket's `validity.expiresAt` or any other signed ticket claim. For an event ticket, the ticket expiry should cover the actual permitted admission window and an explicit operational grace period. If a rescheduled event moves beyond the signed expiry, the initial V1 policy is to reject the expired ticket and issue a replacement ticket with a new ticket ID and a signed supersession relationship. The event update alone MUST NOT extend ticket validity.

A future ticket-scoped amendment facility may allow narrowly allow-listed changes such as an expiry extension. Such an amendment MUST be a separate signed document that references the exact base-ticket digest, ticket ID, monotonic amendment sequence, and previous-amendment digest. The original ticket bytes and proof bundle remain unchanged. Its signer policy, allowable fields, effective-time rules, digest-chain validation, and interaction with Majik Signature archival / expiration semantics are deferred to the owning authority-context / amendment phase. Until that work is specified and implemented, ticket-level changes requiring new claims or validity beyond the original expiry use a replacement ticket. No amendment may silently increase usage allowance, change holder binding, or broaden the entitlement. Until that facility is specified and implemented, ticket-level changes requiring new claims or validity beyond the original expiry use a replacement ticket.

A cancellation is a distinct authority-status update. It MUST NOT be represented as a schedule amendment or in-place ticket mutation.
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
  eventMetadata?: EventMetadataJSON<TCustom>;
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

The `profileData` map is validated by the selected profile version. Its text keys are ordered by bytewise lexicographic order of their deterministic CBOR encodings, as specified in RFC 8949 §4.2.1. For the built-in `event-entry` profile only, `eventId` is encoded as a 16-byte UUID byte string; the JSON authoring representation remains the canonical lowercase UUIDv4 string. Other string-valued profile claims remain text strings. Nested profile maps follow the same deterministic ordering and value restrictions.

Each `extensions` array entry is a fixed map: 0=`namespace` (text), 1=`name` (text), 2=`critical` (boolean), and 3=`value` (bounded JSON-compatible CBOR value). Entries are sorted by UTF-8 `namespace`, then UTF-8 `name`; duplicate `(namespace, name)` pairs are rejected.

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

The V2 envelope carries its seal and signer records. The top-level proof map therefore does not duplicate an `envelopeSeal` object or a separate holder-acceptance object. Holder acceptance, when required, is represented by the holder-purpose signer record in the envelope and the matching signer-proof reference; its key fingerprint MUST equal `holderPolicy.publicKeyFingerprint`. The separate finalization-attestation record remains outside the envelope because it authenticates the exact sealed envelope. The V1 mapper MUST establish a one-to-one match between signer references and envelope records using `keyFingerprint`, and validate the application signer ID, manifest key ID, role, purpose, and exact algorithms without conflating these identifiers. The finalization attestation's record fingerprint MUST match the authority-role proof. Cryptographic verification remains Phase 4.

The envelope's byte string contains exactly the raw CBOR bytes returned by the Majik Signature public V2 envelope serializer. It does not contain `.mjksig` magic bytes or a second container header. The finalization-attestation byte string contains the raw CBOR bytes returned by the public V2 signature-record serializer.

### 9.5 MajikHash representation

Every digest map uses the exact public `MajikHash` CBOR representation: text key `alg` carrying the fully namespaced algorithm identifier, and text key `hash` carrying a native CBOR byte string. The algorithm identifier is mandatory. For V1 ticket digest fields it MUST be `hash:sha3-512`. Hash length MUST NOT be used to infer or replace the algorithm. The canonical JSON representation remains lowercase hexadecimal as defined in §8.

### 9.6 Timestamps and UUIDs

V1 timestamps are exactly UTC strings in the form `YYYY-MM-DDTHH:mm:ss.sssZ`, matching canonical `Date.prototype.toISOString()` output. Parsers reject offset timestamps, local timestamps, missing milliseconds, invalid calendar values, and values whose parsed instant does not re-serialize to the identical string.

UUID fields are validated as canonical lowercase UUIDv4 values at the JSON boundary and encoded as 16-byte CBOR byte strings in RFC 9562 octet order. No mixed-endian UUID conversion is permitted. The event-entry profile's `profileData.eventId` uses the same mapping.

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
| Encoded `metadata` map (including eventMetadata) | 524,288 bytes |
| Inline EventMetadata image | 262,144 bytes |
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

The redeemer additionally requires a durable redemption store. It atomically checks and consumes the allowed usage count and records a receipt. A stateless verifier must never claim that a ticket is unused merely because its signatures are valid.

## 11. Bounded input and parser hardening

The V1 hard ceilings are defined normatively in §9.8. Applications may choose lower limits but MUST NOT raise those protocol limits.

The parser checks the complete document size before decoding. It checks declared byte/text lengths against both the remaining input and the applicable ceiling before allocation. It enforces depth and aggregate item budgets during traversal, detects duplicate map keys before object materialization, and rejects indefinite-length and non-deterministic encodings, unsupported values, malformed UTF-8, and trailing data.

Oversized, malformed, ambiguous, or deeply nested documents fail before invoking cryptographic verification. Profile validators may impose stricter profile-specific bounds.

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

The following versions are independent and MUST be checked explicitly:
- MJKTIX protocol version.
- Payload schema version.
- Container version.
- Ticket profile version.
- Majik Signature envelope / protocol version.

For V1, the outer format marker, protocol version, and container version are all mandatory. The payload carries its own schema identifier and schema version; the selected profile carries its own identifier and version. Majik Signature V2 artifacts are parsed only by the exact V2 public SDK parser.

Unknown fixed map keys are rejected. Adding or changing a fixed payload field requires a new payload schema version. Changing the outer container framing or its interpretation requires a new container version. Changes to protocol security semantics, mandatory roles, canonicalization, proof purpose, algorithm semantics, expiry semantics, or redemption meaning require a reviewed protocol-version decision. A profile-specific claim change must use an explicit profile version.

No version may be inferred from an absent field, key length, decoder behavior, or a failed attempt to parse another version. Every parser uses strict version dispatch. No downgrade or cross-version retry is allowed. Legacy support must be explicit and isolated.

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

## 16. Open and deferred specification decisions

The Phase 2 wire-contract PR closes the following V1 wire decisions:

1. Top-level document, payload, proof, and metadata fields, including exact fixed integer map keys.
2. The logical payload representation and the profile-data map boundary.
3. The canonical payload transcript, domain-separation prefix, and payload/document digest scopes.
4. UUIDv4 JSON and 16-byte CBOR mapping in RFC octet order.
5. MajikHash JSON and CBOR mapping using the public Majik Signature value object.
6. Opaque Majik Signature V2 envelope and finalization-attestation embedding.
7. V1 canonical UTC timestamp representation.
8. Hard parser size, depth, item, collection, extension, signer, and artifact limits.

The following decisions remain open and are assigned to later phases:

1. The authority manifest/trust-bundle wire format and whether it is separately provisioned or embedded by a future protocol.
2. Key rotation, delegation, recovery, revocation, cancellation, and authority-context update record formats.
3. Cryptographic proof collection, exact envelope policy setup, signature `validUntil` requirements, and finalization-attestation signing transcript; Phase 3.
4. Holder enrollment, proof-of-possession, acceptance workflow, and how holder keys are resolved; Phases 3–4.
5. Current authority-context trust and freshness evaluation; Phase 4.
6. Redemption receipts, atomic store transactions, quotas, and multi-device synchronization; Phase 5.
7. Transport profiles for QR, barcode, and NFC; Phase 7.
8. Media-type registration and stable public interoperability commitments; Phase 8.

No future field may be assigned an implicit interpretation. Any incompatible change to the V1 fixed schema, security semantics, canonicalization, or parser ceilings requires an explicit reviewed specification update and, where compatibility requires it, a new schema or protocol version.

V1 implementation conformance is not claimed until the codec, protocol handler, conformance vectors, and adversarial parser tests pass.

See also [Identity, identifiers, and crypto-agile hashing](docs/IDENTITY_AND_HASHING.md) for the normative identifier distinctions, digest scopes, and required test cases.
