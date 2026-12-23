# Display Metadata and EventMetadata

**Status:** Typed display metadata, validation, JSON/CBOR serialization, immutable replacement, the opt-in refresh service, and a Node-only pinned HTTPS GET provider are implemented in this Phase 7 batch. Live-network integration and DNS-rebinding tests remain release gates. For the exact V1 byte/text mappings and parser limits, see [V1 display metadata encoding](V1_DISPLAY_METADATA.md).

## Implementation status

- Generic metadata types and built-in `EventMetadata<TCustom>` are implemented and propagated through drafts, snapshots, documents, finalized values, and profile views (PR #14).
- Metadata validation, JSON/CBOR serialization, MajikMoney values, URL/Base64/binary image handling, and V1 size bounds are implemented (PR #15).
- Immutable metadata replacement creates a new document snapshot while preserving the authenticated payload, digest scopes, and proof bytes (PR #16).
- Trusted refresh origins are configured through authenticated authority manifests (Phase 6). The `metadataRefreshUrl` embedded in an individual ticket remains an unsigned hint.
- `MajikTicketMetadataRefreshService` provides an explicit SDK refresh operation using an injected single-hop provider and an independently authenticated origin resolver scoped to the ticket's exact `authorityId`. Parsing, serialization, verification, and redemption never fetch metadata implicitly.
- The SDK validates each redirect as a separate HTTPS origin, applies an overall deadline and response-byte ceiling, parses strict JSON, validates replacement metadata through `withMetadata()`, and returns the original document unchanged on failure.
- The Node-only `NodeMetadataRefreshProvider` is exported from `majik-ticket/node`. It is a fixed, bodyless GET-only transport: HTTPS port 443, no URL query/credentials/fragments, all DNS answers checked, non-public answers rejected, selected address pinned into the socket lookup, connected peer rechecked after TLS, certificate hostname validation enabled, environment proxies disabled, redirects surfaced manually, compression refused, and response bytes streamed under a hard 25 MiB ceiling. This is only the HTTP response allowance; final V1 outer metadata remains subject to its separate 64 KiB encoded-format limit.
- Other runtimes may inject their own provider, but that adapter is trusted application code. The service cannot stop an intentionally malicious custom provider from ignoring the interface; equivalent network protections must be implemented and reviewed before use.

## 1. Purpose and security boundary

MajikTicket already has an optional `metadata` field in the outer MJKTIX document. It is display-only and outside the authenticated payload. The canonical payload digest and full-document digest intentionally exclude it.

The metadata contract supports rich ticket displays without turning display content into an authority or verification input:

- Metadata may be replaced without re-issuing or re-signing the ticket.
- Metadata is never copied into `profileData`, signed claims, the signature envelope, or the finalization attestation.
- Metadata must not decide validity, expiry, usage allowance, holder binding, signer authorization, revocation, or redemption eligibility.
- A metadata update creates a new immutable document snapshot; it does not mutate an existing `MajikTicketDocument` instance. The signed payload and proof bundle remain byte-for-byte identical.
- Parsing and verification remain offline operations and must never fetch metadata automatically.

The serialized outer document may change when its unsigned metadata changes. This is expected: the signatures remain valid because the metadata field is outside the signed transcript and the document digest scope.

## 2. TypeScript contract (implemented in PR #14)

The public model uses a generic metadata parameter threaded through draft input, draft snapshot, document data, immutable draft/document/finalized classes, and profile projections. The default preserves source compatibility for callers that do not supply a custom metadata type.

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

1. Resolve the permitted origin from independently trusted configuration for the exact authority ID on the ticket. A trust bundle for another authority must never authorize the refresh.
2. Use a dedicated metadata-only origin whose paths are safe and read-only. The authority manifest currently authenticates origins, not path prefixes, so do not allowlist a general-purpose origin that also serves administrative endpoints.
3. Require HTTPS on port 443, without credentials, fragments, or query strings.
4. Revalidate every redirect against the ticket authority's authenticated origin list. The network provider must also reject loopback, private, link-local, multicast, and other reserved destinations after DNS resolution.
5. Apply request timeouts, response-byte limits, content-type checks, and strict metadata-schema validation.
6. Reject attempts to update signed claims or security decisions through the metadata response.
7. Preserve the locally stored metadata when the endpoint is absent, unreachable, untrusted, malformed, or over limit.

A successful refresh still yields display metadata, not a signed event amendment. Schedule, cancellation, revocation, admission, and expiry changes must continue to use their authenticated authority mechanisms.

## 7. Refresh integration boundary

Refresh is an explicit caller action through `MajikTicketMetadataRefreshService`; it is not called by parsing, serialization, verification, or redemption. For the initial URL and every redirect, the service calls the injected trust resolver with the ticket's `authorityId` and the candidate URL. It requires HTTPS on port 443, no URL query strings, an overall deadline and response-byte ceiling, JSON content type, and validated metadata schema. A failed or rejected refresh returns the exact original document snapshot.

The Node `NodeMetadataRefreshProvider` implements those network controls for Node.js. It does not use the global proxy agent, and it uses a dedicated Agent with an empty proxy environment. Custom providers for other runtimes remain trusted computing-base code and must implement the same controls. Because the authority manifest only allowlists origins, the allowlisted host must be dedicated to safe read-only metadata; path-level authorization is not currently represented in the manifest schema.

Refresh results are display data only. The service creates a new immutable document through `withMetadata()`; it does not replace the document's authority, profile claims, validity, usage, signer policy, proof bundle, revocation, authority context, eligibility, or redemption state.

## 8. Acceptance tests

- [x] Event metadata requires a non-empty `name` and valid `startsAt`.
- [x] Optional timestamps, time zones, color, venue, URLs, organizer, and display references follow documented validation.
- [x] Custom metadata types propagate through document APIs; reserved metadata markers and event fields are validated.
- [x] MajikMoney round-trips without loss of minor units or currency.
- [x] URL, Base64, and binary images round-trip with type and media type preserved within V1 limits.
- [x] Metadata replacement creates a new snapshot and leaves the original document untouched (PR #16).
- [x] Caller-owned and returned Uint8Array values cannot mutate a document's stored metadata (PR #16).
- [x] Metadata-only replacement leaves canonical payload bytes, payload digest, document digest, signature envelope bytes, and finalization-attestation bytes unchanged (PR #16).
- [x] Metadata refresh is never implicit and is not trusted by the parser/serializer path.
- [x] The explicit refresh service rejects untrusted origins, untrusted/insecure redirects, loops, excessive redirects, oversized returned bodies, invalid content types, invalid UTF-8, duplicate JSON keys, and invalid metadata; failures preserve the original local snapshot (Phase 7 unit tests).
- [x] Unit coverage rejects private/reserved IPv4/IPv6, mixed public/private DNS answers, peer mismatch, unsafe schemes/ports/credentials/fragments/queries, compressed responses, excessive content length, and redirect following (Phase 7 Node provider tests).
- [ ] Live HTTPS integration tests prove DNS pinning, TLS hostname/certificate validation, peer validation, disabled environment proxies, DNS-rebinding resistance, cancellation, and streaming limits against a local test server and hostile endpoints.
