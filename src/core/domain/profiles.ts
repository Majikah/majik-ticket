import type { EventId } from "../identity/ids.js";

/** Names of the built-in, common ticket profiles. */
export const TICKET_PROFILE_IDS = Object.freeze({
  EVENT_ENTRY: "event-entry",
  QUEUE: "queue",
  BOARDING: "boarding",
  RESERVATION: "reservation",
  CLAIM: "claim",
  ACCESS_PASS: "access-pass",
} as const);

export type BuiltInTicketProfileId =
  (typeof TICKET_PROFILE_IDS)[keyof typeof TICKET_PROFILE_IDS];

declare const customProfileIdBrand: unique symbol;
/** Built-in or application-defined namespaced ticket profile identifier. */
export type TicketProfileId =
  | BuiltInTicketProfileId
  | (string & { readonly [customProfileIdBrand]: true });

/** Common EventTicket V1 claims; live schedule details remain in authenticated event context. */
export interface EventTicketProfileData {
  readonly eventId: EventId;
  readonly scheduleRevisionAtIssue: number;
  readonly admissionClass?: string;
  readonly section?: string;
  readonly seat?: string;
  readonly gateId?: string;
}

/** Attendance modality is a signed event-entry@2 entitlement. */
export type EventAttendanceMode = "in-person" | "online" | "hybrid";

/** Explicit signed admission allowlist for event dates or stable session references. */
export type EventAccess =
  | {
      readonly mode: "dates";
      readonly timeZone: string;
      readonly dates: readonly string[];
    }
  | {
      readonly mode: "sessions";
      readonly sessionIds: readonly string[];
    };

/** How an event inclusion was granted to this ticket holder. */
export type EventInclusionSource =
  | { readonly mode: "included" }
  | { readonly mode: "giveaway"; readonly campaignRef?: string }
  | { readonly mode: "paid-addon"; readonly purchaseRef: string };

/** Independently consumable schedule for one signed inclusion. */
export type EventInclusionRedemption =
  | { readonly mode: "once" }
  | { readonly mode: "per-date"; readonly dates: readonly string[] }
  | { readonly mode: "per-session"; readonly sessionIds: readonly string[] };

/** Signed entitlement to collect a catalogue item through MajikEvent. */
export interface EventTicketInclusion {
  readonly inclusionId: string;
  readonly itemRef: string;
  /** Quantity fulfilled atomically for each permitted inclusion scope. */
  readonly quantity: number;
  readonly source: EventInclusionSource;
  readonly redemption: EventInclusionRedemption;
}

/**
 * Event-entry@2 adds explicit attendance and inclusion entitlements.
 * The legacy V1-only singular seat claim is intentionally not accepted.
 */
export interface EventTicketProfileDataV2 extends EventTicketProfileData {
  readonly seat?: never;
  readonly attendanceMode: EventAttendanceMode;
  readonly access: EventAccess;
  /** Total attendees, including the primary attendee. */
  readonly partySize: number;
  readonly seatAssignments?: readonly string[];
  readonly inclusions?: readonly EventTicketInclusion[];
}

/** Version-aware event-entry profile data; an unknown version remains opaque. */
export type EventTicketProfileDataForVersion<V extends number = number> =
  number extends V
    ? EventTicketProfileData | EventTicketProfileDataV2
    : V extends 1
      ? EventTicketProfileData
      : V extends 2
        ? EventTicketProfileDataV2
        : Readonly<Record<string, unknown>>;

/** Queue entitlement claims. */
export interface QueueTicketProfileData {
  readonly queueId: string;
  readonly serviceId: string;
  readonly claimNumber?: string;
  readonly priorityClass?: string;
}

/** Boarding entitlement claims. */
export interface BoardingPassProfileData {
  readonly carrierId: string;
  readonly journeyId: string;
  readonly origin: string;
  readonly destination: string;
  readonly departureAt: string;
  readonly seat?: string;
  readonly boardingGroup?: string;
}

/** Reservation entitlement claims. */
export interface ReservationTicketProfileData {
  readonly resourceId: string;
  readonly startsAt: string;
  readonly endsAt: string;
  readonly locationRef?: string;
  readonly capacityRef?: string;
}

/** Claim-stub entitlement claims. */
export interface ClaimTicketProfileData {
  readonly itemRef: string;
  readonly collectionLocation: string;
  readonly claimWindow: {
    readonly startsAt: string;
    readonly endsAt: string;
  };
}

/** Facility or zone access claims. */
export interface AccessPassProfileData {
  readonly facilityId: string;
  readonly zoneIds: readonly string[];
  readonly accessWindow: {
    readonly startsAt: string;
    readonly endsAt: string;
  };
}

/** Mapping from built-in profile IDs to their strongly typed profile data. */
export interface TicketProfileDataMap {
  "event-entry": EventTicketProfileData;
  queue: QueueTicketProfileData;
  boarding: BoardingPassProfileData;
  reservation: ReservationTicketProfileData;
  claim: ClaimTicketProfileData;
  "access-pass": AccessPassProfileData;
}

/** Profile-data type for a built-in or custom profile ID and schema version. */
export type TicketProfileDataFor<
  P extends TicketProfileId,
  V extends number = number,
> = P extends "event-entry"
  ? EventTicketProfileDataForVersion<V>
  : P extends keyof TicketProfileDataMap
    ? TicketProfileDataMap[P]
    : Readonly<Record<string, unknown>>;

/** Versioned profile selector included in a draft or ticket document. */
export interface TicketProfileDescriptor<
  P extends TicketProfileId = TicketProfileId,
  V extends number = number,
> {
  readonly id: P;
  readonly version: V;
  /** Unknown critical profiles must fail closed. Omitted means critical. */
  readonly critical?: boolean;
}
