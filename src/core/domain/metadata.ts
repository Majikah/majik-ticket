import type { MajikMoney } from "@thezelijah/majik-money";

/** JSON-compatible value used by namespaced extensions and custom metadata fields. */
export type TicketJsonValue =
  | null
  | boolean
  | number
  | string
  | readonly TicketJsonValue[]
  | { readonly [key: string]: TicketJsonValue };

/** Portable JSON inspection shape for the unsigned outer metadata object. */
export type TicketMetadataJSON = Readonly<Record<string, TicketJsonValue>>;

/** Values supported by the in-memory display-metadata model. */
export type TicketMetadataValue =
  | TicketJsonValue
  | Uint8Array
  | MajikMoney
  | { readonly [key: string]: TicketMetadataValue };

/**
 * Generic, display-only metadata attached to the outer ticket document.
 * It is never part of the authenticated payload or ticket document digest.
 */
export type TicketMetadata<
  TFields extends object = Readonly<Record<string, TicketMetadataValue>>,
> = Readonly<TFields>;

/** Application-defined EventMetadata fields must be JSON-compatible and non-secret. */
export type EventMetadataExtension = Readonly<Record<string, TicketJsonValue>>;

/** Human-readable physical venue location; address components vary by jurisdiction. */
export type EventVenueAddress = Readonly<{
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
}>;

/** Physical address or a virtual-only event venue marker. */
export type EventVenue = EventVenueAddress | "online";

/** Supported event image representations. Embedded images are subject to V1 limits. */
export type EventImage =
  | { readonly type: "url"; readonly url: string }
  | {
      readonly type: "binary";
      readonly mediaType: SupportedEventImageMediaType;
      readonly data: Uint8Array;
    }
  | {
      readonly type: "base64";
      readonly mediaType: SupportedEventImageMediaType;
      readonly data: string;
    };

/** Raster media types supported for embedded event images. */
export type SupportedEventImageMediaType =
  | "image/jpeg"
  | "image/png"
  | "image/webp"
  | "image/avif";

/**
 * Built-in event-specific display metadata.
 *
 * TCustom is flattened into the metadata object so application fields remain
 * directly accessible (for example, metadata.track). Custom keys must not
 * collide with the reserved built-in fields.
 */
export type EventMetadata<
  TCustom extends EventMetadataExtension = Record<never, never>,
> = TicketMetadata<{
  /** Human-readable event title. */
  name: string;
  /** Canonical UTC ISO 8601 timestamp with millisecond precision and trailing Z. */
  startsAt: string;
  endsAt?: string;
  /** IANA time-zone identifier, for example Asia/Manila. */
  timeZone?: string;
  /** Six-digit hexadecimal display color, normalized to #RRGGBB. */
  color?: string;
  price?: MajikMoney;
  venue?: EventVenue;
  image?: EventImage;
  /** Human-readable assignment such as a seat, queue number, boarding reference, or zone. */
  displayReference?: string;
  /** Public event information page; separate from the metadata refresh endpoint. */
  websiteUrl?: string;
  /** Optional endpoint hint for an explicit metadata refresh operation. */
  metadataRefreshUrl?: string;
  description?: string;
  organizer?: {
    readonly name: string;
    readonly websiteUrl?: string;
  };
} & TCustom>;
