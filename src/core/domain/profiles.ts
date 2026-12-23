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

/** Union of the built-in ticket profile identifiers. */
export type BuiltInTicketProfileId =
  (typeof TICKET_PROFILE_IDS)[keyof typeof TICKET_PROFILE_IDS];

declare const customProfileIdBrand: unique symbol;
/** Built-in or application-defined namespaced ticket profile identifier. */
export type TicketProfileId =
  | BuiltInTicketProfileId
  | (string & { readonly [customProfileIdBrand]: true });

/** Shared identity and descriptive claims for event-entry tickets. */
export interface EventTicketProfileDataBase {
  readonly eventId: EventId;
  readonly scheduleRevisionAtIssue: number;
  readonly admissionClass?: string;
  readonly section?: string;
  readonly gateId?: string;
}

/** Basic or entitlement-bearing event-entry@1 claims. */
export type EventTicketProfileData =
  | (EventTicketProfileDataBase & {
      readonly seat?: string;
      readonly attendanceMode?: never;
      readonly access?: never;
      readonly partySize?: never;
      readonly seatAssignments?: never;
      readonly inclusions?: never;
    })
  | EventTicketEntitlementProfileData;

/** Attendance modality is a signed event-entry@1 entitlement. */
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
 * Strongly typed shape for event-entry@1 tickets that carry explicit
 * attendance, party, and inclusion entitlements.
 */
export type EventTicketEntitlementProfileData = EventTicketProfileDataBase & {
  readonly seat?: never;
  readonly attendanceMode: EventAttendanceMode;
  readonly access: EventAccess;
  /** Total attendees, including the primary attendee. */
  readonly partySize: number;
  readonly seatAssignments?: readonly string[];
  readonly inclusions?: readonly EventTicketInclusion[];
};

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

/** Profile-data type for a built-in or custom profile ID. */
export type TicketProfileDataFor<P extends TicketProfileId> =
  P extends keyof TicketProfileDataMap
    ? TicketProfileDataMap[P]
    : Readonly<Record<string, unknown>>;

/** Versioned profile selector included in a draft or ticket document. */
export interface TicketProfileDescriptor<P extends TicketProfileId = TicketProfileId> {
  readonly id: P;
  readonly version: P extends "event-entry" ? 1 : number;
  /** Unknown critical profiles must fail closed. Omitted means critical. */
  readonly critical?: boolean;
}
