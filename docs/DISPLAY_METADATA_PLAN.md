# Display Metadata and EventMetadata Plan

**Status:** Phase 2 implementation in progress. The type contract and V1 metadata validation/codecs are merged; immutable replacement and digest/proof-invariance coverage are the current batch. Phases 6 and 7 remain planned.

## 0. Implementation checklist

Status key: **Done** = merged; **Current PR** = included in this implementation batch; **Open** = not yet implemented.

| Workstream | Status | Delivery / notes |
|---|---|---|
| Display-metadata security boundary and design | Done | Planning baseline, PR #12 |
| Generic metadata types and propagation through drafts/documents/profiles | Done | PR #14 |
| Built-in EventMetadata type and custom-field model | Done | PR #14 |
| Runtime metadata validation and the V1 64 KiB limit | Done | PR #15 |
| MajikMoney exact minor-unit representation | Done | PR #15 |
| Image URL, Base64 and CBOR byte-string encoding | Done | PR #15 |
| JSON inspection representation and bounded Base64 input | Done | PR #15 |
| Immutable metadata replacement and byte-buffer isolation | Current PR | This batch |
| Payload/document digest and proof-artifact invariance tests | Current PR | This batch |
| Independently trusted refresh-origin configuration | Open | Phase 6 |
| Opt-in safe metadata refresh adapter | Open | Phase 7 |

### Phase 2 delivery record

- [x] Define generic typed metadata and EventMetadata<TCustom> (PR #14).
- [x] Propagate metadata generics through draft input/snapshot, document data, finalized data and profile projections (PR #14).
- [x] Validate EventMetadata fields, custom data, reserved serialization tags, bounds and the fixed 64 KiB metadata ceiling (PR #15).
- [x] Integrate exact MajikMoney minor-unit/currency conversion (PR #15).
- [x] Add event-image URL/Base64/binary forms and generic Uint8Array support (PR #15).
- [x] Add strict JSON and deterministic CBOR metadata round trips (PR #15).
- [ ] Snapshot caller-owned metadata bytes, return detached byte-array views, and provide immutable metadata replacement (current PR).
- [ ] Prove payload bytes, payload digest, document digest, envelope bytes, and finalization-attestation bytes remain unchanged after replacement (current PR).
- [ ] Close Phase 2 after maintainer review and local typecheck/test validation.


**Status:** Phase 2 implementation in progress. The type contract and V1 metadata validation/codecs are merged; immutable replacement and digest/proof-invariance coverage are the current batch. Phases 6 and 7 remain planned.

## 0. Implementation checklist

Status key: **Done** = merged; **Current PR** = included in this implementation batch; **Open** = not yet implemented.

| Workstream | Status | Delivery / notes |
|---|---|---|
| Display-metadata security boundary and design | Done | Planning baseline, PR #12 |
| Generic metadata types and propagation through drafts/documents/profiles | Done | PR #14 |
| Built-in EventMetadata type and custom-field model | Done | PR #14 |
| Runtime metadata validation and the V1 64 KiB limit | Done | PR #15 |
| MajikMoney exact minor-unit representation | Done | PR #15 |
| Image URL, Base64 and CBOR byte-string encoding | Done | PR #15 |
| JSON inspection representation and bounded Base64 input | Done | PR #15 |
| Immutable metadata replacement and byte-buffer isolation | Current PR | This batch |
| Payload/document digest and proof-artifact invariance tests | Current PR | This batch |
| Independently trusted refresh-origin configuration | Open | Phase 6 |
| Opt-in safe metadata refresh adapter | Open | Phase 7 |

### Phase 2 delivery record

- [x] Define generic typed metadata and EventMetadata<TCustom> (PR #14).
- [x] Propagate metadata generics through draft input/snapshot, document data, finalized data and profile projections (PR #14).
- [x] Validate EventMetadata fields, custom data, reserved serialization tags, bounds and the fixed 64 KiB metadata ceiling (PR #15).
- [x] Integrate exact MajikMoney minor-unit/currency conversion (PR #15).
- [x] Add event-image URL/Base64/binary forms and generic Uint8Array support (PR #15).
- [x] Add strict JSON and deterministic CBOR metadata round trips (PR #15).
- [ ] Snapshot caller-owned metadata bytes, return detached byte-array views, and provide immutable metadata replacement (current PR).
- [ ] Prove payload bytes, payload digest, document digest, envelope bytes, and finalization-attestation bytes remain unchanged after replacement (current PR).
- [ ] Close Phase 2 after maintainer review and local typecheck/test validation.

# Display Metadata and EventMetadata Plan



## 1. Purpose and security boundary

MajikTicket already has an optional `metadata` field in the outer MJKTIX document. It is display-only and outside the authenticated payload. The canonical payload digest and full-document digest intentionally exclude it.

The feature will make this area useful to ticket displays without turning it into an authority or verification input:

- Metadata may be replaced without re-issuing or re-signing the ticket.
- Metadata is never copied into `profileData`, signed claims, the signature envelope, or the finalization attestation.
- Metadata must not decide validity, expiry, usage allowance, holder binding, signer authorization, revocation, or redemption eligibility.
- A metadata update creates a new immutable document snapshot; it does not mutate an existing `MajikTicketDocument` instance. The signed payload and proof bundle remain byte-for-byte identical.
- Parsing and verification remain offline operations and must never fetch metadata automatically.

The serialized outer document may change when its unsigned metadata changes. This is expected: the signatures remain valid because the metadata field is outside the signed transcript and the document digest scope.

## 2. TypeScript contract (implemented in PR #14)

The public model should have a generic metadata parameter threaded through draft input, draft snapshot, document data, immutable draft/document/finalized classes, and profile projections. The default must preserve source compatibility for callers that do not supply a custom metadata type.

The implemented event specialization is:

```ts
import type { MajikMoney } from "@thezelijah/majik-money";

export type EventMetadata<TCustom extends EventMetadataExtension = Record<never, never>> =
  Readonly<{
    /** Human-readable event title. */
    name: string;
    /** ISO 8601/RFC 3339 instant with an explicit UTC offset. */
    startsAt: string;
    endsAt?: string;
    /** IANA time-zone identifier, e.g. Asia/Manila. */
    timeZone?: string;
    /** Hexadecimal display color, normalized to #RRGGBB. */
    color?: string;
    price?: MajikMoney;
    venue?: EventVenue;
    image?: EventImage;
    /** Human-readable assignment, e.g. Seat 14A, Queue #042, or Zone B. */
    displayReference?: string;
    /** Public information page; not the metadata refresh endpoint. */
    websiteUrl?: string;
    /** Optional endpoint hint for an explicit metadata refresh operation. */
    metadataRefreshUrl?: string;
    description?: string;
    organizer?: {
      name: string;
      websiteUrl?: string;
    };
  } & TCustom>;

export interface EventVenue {
  name?: string;
  street?: string;
  area?: string;
  city?: string;
  state?: string;
  postalCode?: string;
  country?: string;
  /** ISO 3166-1 alpha-2 code when known. */
  countryCode?: string;
  latitude?: number;
  longitude?: number;
}

export type EventImage =
  | { type: "url"; url: string }
  | { type: "binary"; mediaType: SupportedEventImageMediaType; data: Uint8Array }
  | { type: "base64"; mediaType: SupportedEventImageMediaType; data: string };

export type SupportedEventImageMediaType =
  | "image/jpeg"
  | "image/png"
  | "image/webp"
  | "image/avif";

/** Application-defined fields must remain bounded, non-secret JSON values. */
export type EventMetadataExtension = Record<string, TicketJsonValue>;
```

Example application extension:

```ts
type ConferenceMetadata = EventMetadata<{
  track: string;
  speakers: readonly string[];
  registrationDesk?: string;
}>;
```

The generic extension is flattened so application fields remain directly accessible (for example, `metadata.track`). The implementation must reject collisions with reserved built-in metadata keys and keep custom fields bounded and JSON-compatible.

The implemented generic names are part of the public API. The metadata parameter is propagated through the common ticket types and profile projections. `EventMetadata` is the event-profile specialization; other profiles may define their own metadata specializations over the same generic outer-document property.

## 3. Field semantics

| Field | Proposed semantics |
|---|---|
| `name` | Required human-readable event display label. |
| `startsAt` | Required ISO 8601/RFC 3339 timestamp including an explicit offset. |
| `endsAt` | Optional event end instant with the same timestamp rules. |
| `timeZone` | Optional IANA time-zone name for faithful local presentation and DST behavior. |
| `color` | Optional six-digit hex color, normalized to `#RRGGBB`. |
| `price` | Optional `MajikMoney` value; it describes a displayed price and is not proof of payment. |
| `venue` | Optional human-readable location. Address components remain individually optional for different countries and venue types. |
| `image` | Optional URL or bounded embedded raster image. |
| `displayReference` | Optional generic assignment label such as a seat, queue number, boarding reference, or zone. It is not a replacement for `ticketId`. |
| `websiteUrl` | Optional public event/organizer information website. |
| `metadataRefreshUrl` | Optional fetch endpoint hint, distinct from `websiteUrl`. It is not trusted merely because it appears in the ticket. |
| `description` | Optional short display description. |
| `organizer` | Optional display identity and public website for the organizer. |

Use `postalCode` instead of `zip` because it is jurisdiction-neutral. Keep `country` as a human-readable value and `countryCode` as a machine-readable ISO code. Venue coordinates are an optional pair: latitude and longitude must either both be present or both be absent.

Avoid an unsigned `status` field that looks authoritative (for example, cancelled or rescheduled). Event cancellation and schedule changes belong to authenticated authority-context updates. Display metadata may show explanatory text, but it cannot override those signed records.

## 4. Money representation

Use `MajikMoney` from `@thezelijah/majik-money` for the in-memory `price` property. The current package API exposes `MajikMoney.toJSON()` and `MajikMoney.parseFromJSON()`; its JSON amount is a string in minor units with an ISO 4217 currency code. Preserve that representation exactly. Do not convert through JavaScript floating-point major-unit numbers during serialization or parsing.

The ticket SDK should explicitly normalize/rehydrate the price field at the metadata boundary. Tests must prove exact minor-unit and currency preservation. Package version/API compatibility must be checked and pinned as part of implementation; do not create another money class or currency registry.

## 5. Image representation and limits

Use an explicit discriminated union rather than guessing whether an arbitrary string is a URL or Base64:

- URL: a normal HTTP(S) image URL.
- Binary: a `Uint8Array` plus an explicit supported raster media type.
- Base64: a Base64 string plus an explicit supported raster media type.

For CBOR, binary image data should be represented as a native byte string. For JSON inspection, it should be projected to the tagged Base64 representation. A URL remains a URL and is not fetched during parse or serialization.

Do not allow SVG or arbitrary active content as embedded images. Validate the media type and inspect file signatures rather than trusting the declared media type alone. Enforce the existing V1 outer-metadata ceiling (64 KiB) and overall document ceiling; embedded image bytes consume that same budget. Do not increase or bypass a frozen V1 parser ceiling to accommodate larger posters. Use a URL for larger assets, or propose an explicitly versioned limit change separately.

## 6. Metadata refresh and trust

`metadataRefreshUrl` is an unsigned hint. An attacker can replace it in an untrusted ticket, so the SDK MUST NOT describe it as an official or trusted source solely because it is present.

The refresh operation is opt-in and separate from parsing, verification, and redemption. It should use an injected provider and:

1. Resolve the permitted origin from independently trusted authority configuration or an explicit caller allow-list.
2. Require HTTPS by default.
3. Revalidate every redirect destination and block loopback, private, link-local, multicast, and other reserved destinations.
4. Apply request timeouts, response-byte limits, content-type checks, and strict metadata-schema validation.
5. Reject attempts to update signed claims or security decisions through the metadata response.
6. Preserve the locally stored metadata when the endpoint is absent, unreachable, untrusted, malformed, or over limit.

A successful refresh still yields display metadata, not a signed event amendment. Schedule, cancellation, revocation, admission, and expiry changes must continue to use their authenticated authority mechanisms.

## 7. Phase assignment

### Phase 2 — typed outer metadata and serialization (in progress)

- [x] Define the generic typed metadata contract and built-in `EventMetadata<TCustom>` (PR #14).
- [x] Thread the metadata generic through common ticket input, snapshot, document, finalized, and profile types (PR #14).
- [x] Integrate `MajikMoney` JSON normalization/rehydration (PR #15).
- [x] Add image URL, Base64, and bounded binary CBOR support while preserving the V1 size ceiling (PR #15).
- [x] Add strict metadata validation and JSON/CBOR round-trip tests (PR #15).
- [ ] Add immutable metadata replacement and tests proving the payload, both digest scopes, and proofs remain unchanged (current PR).

### Phase 6 — authenticated refresh-origin configuration (open)

- [ ] Define how an authority's independently trusted manifest/configuration binds a refresh origin to the relevant authority/event.
- [ ] Define origin changes, key rotation, and offline freshness behavior.
- [x] Never infer trust from the unsigned `metadataRefreshUrl` alone.

### Phase 7 — optional refresh integration (open)

- [ ] Implement an injected, opt-in metadata-refresh provider with SSRF, redirect, timeout, response-size, content-type, and schema safeguards.
- [ ] Preserve cached metadata on failure.
- [x] Keep network access out of parsing, signature verification, and redemption.

## 8. Acceptance tests

- [x] Event metadata requires a non-empty `name` and valid `startsAt`.
- [x] Optional timestamps, time zones, color, venue, URLs, organizer, and display references follow documented validation.
- [x] Custom metadata types propagate through document APIs; reserved metadata markers and event fields are validated.
- [x] MajikMoney round-trips without loss of minor units or currency.
- [x] URL, Base64, and binary images round-trip with type and media type preserved within V1 limits.
- [ ] Metadata replacement creates a new snapshot and leaves the original document untouched (current PR).
- [ ] Caller-owned and returned Uint8Array values cannot mutate a document's stored metadata (current PR).
- [ ] Metadata-only replacement leaves canonical payload bytes, payload digest, document digest, signature envelope bytes, and finalization-attestation bytes unchanged (current PR).
- [x] Metadata refresh is never implicit and is not trusted by the parser/serializer path.
- [ ] Untrusted origins, redirects, private destinations, oversize responses, invalid content types, and malformed refresh responses are rejected; the local snapshot remains available (Phase 7).
