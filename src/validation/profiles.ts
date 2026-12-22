import { parseEventId } from "../identity/ids.js";
import { MAJIK_TICKET_ERROR, MajikTicketValidationError } from "../errors/errors.js";
import type {
  AccessPassProfileData,
  BoardingPassProfileData,
  ClaimTicketProfileData,
  EventTicketProfileData,
  QueueTicketProfileData,
  ReservationTicketProfileData,
} from "../domain/profiles.js";
import {
  assertCanonicalUtcTimestamp,
  assertNonEmptyString,
  assertPositiveInteger,
  isPlainRecord,
} from "./common.js";

function record(value: unknown, field: string): Record<string, unknown> {
  if (!isPlainRecord(value)) {
    throw new MajikTicketValidationError(`${field} must be an object.`, field);
  }
  return value;
}

function assertExactKeys(
  value: Record<string, unknown>,
  allowed: readonly string[],
  field: string,
): void {
  const allowedSet = new Set(allowed);
  for (const key of Object.keys(value)) {
    if (!allowedSet.has(key)) {
      throw new MajikTicketValidationError(
        `${field} contains an unsupported profile claim: ${key}.`,
        `${field}.${key}`,
        MAJIK_TICKET_ERROR.INVALID_PROFILE_DATA,
      );
    }
  }
}

/** Validate event-entry claims without importing MajikEvent domain models. */
export function validateEventTicketProfileData(value: unknown): asserts value is EventTicketProfileData {
  const data = record(value, "profileData");
  assertExactKeys(data, ["eventId", "scheduleRevisionAtIssue", "admissionClass", "section", "seat", "gateId"], "profileData");
  parseEventId(data.eventId);
  assertPositiveInteger(data.scheduleRevisionAtIssue, "profileData.scheduleRevisionAtIssue");
  for (const key of ["admissionClass", "section", "seat", "gateId"] as const) {
    if (data[key] !== undefined) assertNonEmptyString(data[key], `profileData.${key}`, 256);
  }
}

/** Validate queue entitlement claims. */
export function validateQueueTicketProfileData(value: unknown): asserts value is QueueTicketProfileData {
  const data = record(value, "profileData");
  assertExactKeys(data, ["queueId", "serviceId", "claimNumber", "priorityClass"], "profileData");
  assertNonEmptyString(data.queueId, "profileData.queueId", 256);
  assertNonEmptyString(data.serviceId, "profileData.serviceId", 256);
  if (data.claimNumber !== undefined) assertNonEmptyString(data.claimNumber, "profileData.claimNumber", 256);
  if (data.priorityClass !== undefined) assertNonEmptyString(data.priorityClass, "profileData.priorityClass", 128);
}

/** Validate boarding entitlement claims. */
export function validateBoardingPassProfileData(value: unknown): asserts value is BoardingPassProfileData {
  const data = record(value, "profileData");
  assertExactKeys(data, ["carrierId", "journeyId", "origin", "destination", "departureAt", "seat", "boardingGroup"], "profileData");
  for (const key of ["carrierId", "journeyId", "origin", "destination"] as const) {
    assertNonEmptyString(data[key], `profileData.${key}`, 256);
  }
  assertCanonicalUtcTimestamp(data.departureAt, "profileData.departureAt");
  if (data.seat !== undefined) assertNonEmptyString(data.seat, "profileData.seat", 64);
  if (data.boardingGroup !== undefined) assertNonEmptyString(data.boardingGroup, "profileData.boardingGroup", 64);
}

/** Validate resource reservation claims. */
export function validateReservationTicketProfileData(value: unknown): asserts value is ReservationTicketProfileData {
  const data = record(value, "profileData");
  assertExactKeys(data, ["resourceId", "startsAt", "endsAt", "locationRef", "capacityRef"], "profileData");
  assertNonEmptyString(data.resourceId, "profileData.resourceId", 256);
  assertCanonicalUtcTimestamp(data.startsAt, "profileData.startsAt");
  assertCanonicalUtcTimestamp(data.endsAt, "profileData.endsAt");
  if (Date.parse(data.endsAt) <= Date.parse(data.startsAt)) {
    throw new MajikTicketValidationError("Reservation endsAt must be later than startsAt.", "profileData.endsAt");
  }
  if (data.locationRef !== undefined) assertNonEmptyString(data.locationRef, "profileData.locationRef", 512);
  if (data.capacityRef !== undefined) assertNonEmptyString(data.capacityRef, "profileData.capacityRef", 256);
}

/** Validate claim-stub collection window. */
export function validateClaimTicketProfileData(value: unknown): asserts value is ClaimTicketProfileData {
  const data = record(value, "profileData");
  assertExactKeys(data, ["itemRef", "collectionLocation", "claimWindow"], "profileData");
  assertNonEmptyString(data.itemRef, "profileData.itemRef", 512);
  assertNonEmptyString(data.collectionLocation, "profileData.collectionLocation", 512);
  const window = record(data.claimWindow, "profileData.claimWindow");
  assertExactKeys(window, ["startsAt", "endsAt"], "profileData.claimWindow");
  assertCanonicalUtcTimestamp(window.startsAt, "profileData.claimWindow.startsAt");
  assertCanonicalUtcTimestamp(window.endsAt, "profileData.claimWindow.endsAt");
  if (Date.parse(window.endsAt) <= Date.parse(window.startsAt)) {
    throw new MajikTicketValidationError("Claim window endsAt must be later than startsAt.", "profileData.claimWindow.endsAt");
  }
}

/** Validate a facility pass and its access window. */
export function validateAccessPassProfileData(value: unknown): asserts value is AccessPassProfileData {
  const data = record(value, "profileData");
  assertExactKeys(data, ["facilityId", "zoneIds", "accessWindow"], "profileData");
  assertNonEmptyString(data.facilityId, "profileData.facilityId", 256);
  if (!Array.isArray(data.zoneIds) || data.zoneIds.length === 0 || data.zoneIds.length > 128) {
    throw new MajikTicketValidationError("zoneIds must contain between 1 and 128 zone identifiers.", "profileData.zoneIds");
  }
  const seen = new Set<string>();
  for (const [index, zoneId] of data.zoneIds.entries()) {
    assertNonEmptyString(zoneId, `profileData.zoneIds[${index}]`, 128);
    if (seen.has(zoneId)) throw new MajikTicketValidationError("zoneIds must be unique.", "profileData.zoneIds");
    seen.add(zoneId);
  }
  const window = record(data.accessWindow, "profileData.accessWindow");
  assertExactKeys(window, ["startsAt", "endsAt"], "profileData.accessWindow");
  assertCanonicalUtcTimestamp(window.startsAt, "profileData.accessWindow.startsAt");
  assertCanonicalUtcTimestamp(window.endsAt, "profileData.accessWindow.endsAt");
  if (Date.parse(window.endsAt) <= Date.parse(window.startsAt)) {
    throw new MajikTicketValidationError("Access window endsAt must be later than startsAt.", "profileData.accessWindow.endsAt");
  }
}
