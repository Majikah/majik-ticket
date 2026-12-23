# MJKTIX V1 display metadata encoding

This document defines the exact V1 JSON/CBOR representation and parser limits. For the wider metadata type model, field semantics, and refresh trust boundary, see [Display Metadata and EventMetadata](DISPLAY_METADATA.md).

MJKTIX V1 display metadata is an optional, unsigned outer-document map. It is not part of the authenticated payload, canonical payload digest, or canonical document digest. Changing this metadata does not change the signed ticket claims or either digest scope.

The in-memory domain model may contain `MajikMoney`, `Uint8Array`, and the typed `EventImage` union. The JSON inspection form and deterministic CBOR form use explicit representations so parsing never guesses the meaning of an arbitrary string or byte string.

## Immutable metadata replacement

`MajikTicketDocument.withMetadata(metadata)` creates a new immutable document snapshot. The original document remains unchanged, while its ticket payload and complete proof bundle are retained. The method does not re-sign or re-finalize the ticket.

Metadata is copied when a document is constructed. The `metadata` getter and `toData()` return detached metadata snapshots; embedded and custom `Uint8Array` values are copied because JavaScript cannot freeze typed-array elements. Mutating either the caller's original buffer or a buffer returned by a getter cannot modify the document's stored metadata.

The replacement changes the serialized outer document bytes, but not the canonical payload bytes, payload digest, or document digest. The signature envelope and finalization-attestation artifacts remain byte-for-byte identical.

## MajikMoney

A money value is represented by a text-keyed map with these exact fields:

| Key | Value |
|---|---|
| `__type` | `"MajikMoney"` |
| `amount` | Integral minor-unit amount as a decimal string |
| `currency` | Uppercase ISO 4217 currency code |

The amount is never converted through a JavaScript floating-point major-unit value. Parsing uses `MajikMoney.parseFromJSON()` and confirms that the amount and currency round-trip unchanged.

## Event images

The image object uses an explicit `type` discriminator.

- `url`: `{ type: "url", url: "https://..." }`; only absolute HTTP(S) URLs without embedded credentials are accepted.
- `binary`: `{ type: "binary", mediaType, data: Uint8Array }` in memory.
- `base64`: `{ type: "base64", mediaType, data: string }` in memory.

Embedded images accept only JPEG, PNG, WebP, and AVIF media types. The byte signature must match the declared type. In CBOR, embedded image data is a native byte string. In the JSON inspection representation, binary images are projected to the Base64 variant; Base64 strings remain Base64 strings. Parsing JSON never fetches URL images.

## Other byte arrays

A generic `Uint8Array` metadata value is a native CBOR byte string. In JSON inspection output it is represented as:

```json
{
  "__type": "MajikTicketBytes",
  "data": "AQID"
}
```

The Base64 data must be canonical padded Base64, including zero padding bits.

## Venue coordinates

V1 does not encode floating-point CBOR or JSON numbers. In-memory venue `latitude` and `longitude` remain numbers, bounded to geographic ranges and at most seven decimal places. The V1 JSON inspection and CBOR representations encode these coordinate members as canonical decimal text, then rehydrate them to numbers when parsed. Both coordinates must be present together.

## Bounds and validation

The outer metadata map is limited to 64 KiB of deterministic CBOR, including map keys, image bytes, and all nested values. The strict JSON reader permits Base64 strings within the outer `metadata` object up to the 87,384-character padded expansion needed to represent 64 KiB; ordinary JSON text strings elsewhere retain the existing 16 KiB limit. Decoded Base64 bytes and the complete canonical CBOR metadata map are still checked against the 64 KiB cap. This PR does not change any other V1 document or CBOR limits. Metadata is limited to 64 top-level entries and bounded nested collections, nesting, and text; floats, cycles, accessors, unsafe object keys, unsupported class instances, and malformed tagged values are rejected. The JSON/CBOR parsers require coordinates to arrive as canonical decimal text rather than accepting integer or floating-point alternatives.

`metadataRefreshUrl` remains an unsigned display hint. Parsing, serialization, digest calculation, verification, and redemption do not perform network access or trust this URL.
