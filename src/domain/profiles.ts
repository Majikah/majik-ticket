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

/** Common EventTicket claims; live schedule details remain in authenticated event context. */
export interface EventTicketProfileData {
  readonly eventId: EventId;
  readonly scheduleRevisionAtIssue: number;
  readonly admissionClass?: string;
  readonly section?: string;
  readonly seat?: string;
  readonly gateId?: string;
}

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
  readonly version: number;
  /** Unknown critical profiles must fail closed. Omitted means critical. */
  readonly critical?: boolean;
}
