import { parseEventId } from "../identity/ids.js";
import { MAJIK_TICKET_ERROR, MajikTicketValidationError } from "../errors/errors.js";
import type {
  AccessPassProfileData,
  BoardingPassProfileData,
  ClaimTicketProfileData,
  EventTicketProfileData,
  EventTicketEntitlementProfileData,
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

/** Validate event-entry@1 claims, including optional explicit entitlements. */
export function validateEventTicketProfileData(value: unknown): asserts value is EventTicketProfileData {
  const data = record(value, "profileData");
  const entitlementKeys = ["attendanceMode", "access", "partySize", "seatAssignments", "inclusions"];
  if (entitlementKeys.some((key) => data[key] !== undefined)) {
    validateEventTicketEntitlementProfileData(value);
    return;
  }

  assertExactKeys(
    data,
    ["eventId", "scheduleRevisionAtIssue", "admissionClass", "section", "seat", "gateId", ...entitlementKeys],
    "profileData",
  );
  parseEventId(data.eventId);
  assertPositiveInteger(data.scheduleRevisionAtIssue, "profileData.scheduleRevisionAtIssue");
  for (const key of ["admissionClass", "section", "seat", "gateId"] as const) {
    if (data[key] !== undefined) assertNonEmptyString(data[key], `profileData.${key}`, 256);
  }
}

const MAX_EVENT_ACCESS_DATES = 3_660;
const MAX_EVENT_SESSION_IDS = 4_096;
const MAX_EVENT_PARTY_SIZE = 10_000;
const MAX_EVENT_SEAT_ASSIGNMENTS = 10_000;
const MAX_EVENT_INCLUSIONS = 128;
const MAX_EVENT_INCLUSION_QUANTITY = 1_000_000;

function invalidProfile(field: string, message: string): never {
  throw new MajikTicketValidationError(message, field, MAJIK_TICKET_ERROR.INVALID_PROFILE_DATA);
}

function compareUtf8(left: string, right: string): number {
  const encoder = new TextEncoder();
  const a = encoder.encode(left);
  const b = encoder.encode(right);
  const length = Math.min(a.length, b.length);
  for (let index = 0; index < length; index += 1) {
    if (a[index] !== b[index]) return a[index]! - b[index]!;
  }
  return a.length - b.length;
}

function validateStringList(
  value: unknown,
  field: string,
  maximum: number,
  maximumLength: number,
  requireSorted: boolean,
): readonly string[] {
  if (!Array.isArray(value) || value.length === 0 || value.length > maximum) {
    invalidProfile(field, `${field} must contain between 1 and ${maximum} values.`);
  }
  const seen = new Set<string>();
  let previous: string | undefined;
  for (const [index, item] of value.entries()) {
    assertNonEmptyString(item, `${field}[${index}]`, maximumLength);
    if (seen.has(item)) invalidProfile(field, `${field} values must be unique.`);
    if (requireSorted && previous !== undefined && compareUtf8(previous, item) >= 0) {
      invalidProfile(field, `${field} values must be sorted in ascending UTF-8 order.`);
    }
    seen.add(item);
    previous = item;
  }
  return value as readonly string[];
}

function validateEventCalendarDate(value: unknown, field: string): asserts value is string {
  assertNonEmptyString(value, field, 10);
  const match = /^(\d{4})-(\d{2})-(\d{2})$/.exec(value);
  if (!match) invalidProfile(field, `${field} must use YYYY-MM-DD calendar-date form.`);
  const year = Number(match[1]);
  const month = Number(match[2]);
  const day = Number(match[3]);
  if (year < 1 || month < 1 || month > 12 || day < 1) {
    invalidProfile(field, `${field} is not a valid Gregorian calendar date.`);
  }
  const leap = year % 4 === 0 && (year % 100 !== 0 || year % 400 === 0);
  const monthLengths = [31, leap ? 29 : 28, 31, 30, 31, 30, 31, 31, 30, 31, 30, 31];
  if (day > monthLengths[month - 1]!) {
    invalidProfile(field, `${field} is not a valid Gregorian calendar date.`);
  }
}

function validateEventDateList(value: unknown, field: string): readonly string[] {
  const dates = validateStringList(value, field, MAX_EVENT_ACCESS_DATES, 10, true);
  dates.forEach((date, index) => validateEventCalendarDate(date, `${field}[${index}]`));
  return dates;
}

function validateEventTimeZone(value: unknown, field: string): asserts value is string {
  assertNonEmptyString(value, field, 128);
  // ECMA-402 also accepts fixed-offset time-zone identifiers. Event date
  // semantics require a named IANA zone so daylight-saving rules are stable.
  if (/^[+-]\d{2}:?\d{2}$/.test(value)) {
    invalidProfile(field, `${field} must be a named IANA time-zone identifier, not a fixed offset.`);
  }
  try {
    const resolved = new Intl.DateTimeFormat("en-US", { timeZone: value }).resolvedOptions().timeZone;
    if (!resolved) invalidProfile(field, `${field} must be a valid IANA time-zone identifier.`);
  } catch {
    invalidProfile(field, `${field} must be a valid IANA time-zone identifier.`);
  }
}

function validateEventAccess(value: unknown, field: string): { mode: "dates"; dates: readonly string[] } | { mode: "sessions"; sessionIds: readonly string[] } {
  const access = record(value, field);
  if (access.mode === "dates") {
    assertExactKeys(access, ["mode", "timeZone", "dates"], field);
    validateEventTimeZone(access.timeZone, field + ".timeZone");
    return { mode: "dates", dates: validateEventDateList(access.dates, field + ".dates") };
  }
  if (access.mode === "sessions") {
    assertExactKeys(access, ["mode", "sessionIds"], field);
    return {
      mode: "sessions",
      sessionIds: validateStringList(access.sessionIds, field + ".sessionIds", MAX_EVENT_SESSION_IDS, 256, true),
    };
  }
  invalidProfile(field + ".mode", `${field}.mode must be dates or sessions.`);
}

function validateEventInclusionSource(value: unknown, field: string): void {
  const source = record(value, field);
  if (source.mode === "included") {
    assertExactKeys(source, ["mode"], field);
    return;
  }
  if (source.mode === "giveaway") {
    assertExactKeys(source, ["mode", "campaignRef"], field);
    if (source.campaignRef !== undefined) assertNonEmptyString(source.campaignRef, field + ".campaignRef", 512);
    return;
  }
  if (source.mode === "paid-addon") {
    assertExactKeys(source, ["mode", "purchaseRef"], field);
    assertNonEmptyString(source.purchaseRef, field + ".purchaseRef", 512);
    return;
  }
  invalidProfile(field + ".mode", `${field}.mode must be included, giveaway, or paid-addon.`);
}

function validateEventInclusionRedemption(
  value: unknown,
  field: string,
  access: { mode: "dates"; dates: readonly string[] } | { mode: "sessions"; sessionIds: readonly string[] },
): void {
  const redemption = record(value, field);
  if (redemption.mode === "once") {
    assertExactKeys(redemption, ["mode"], field);
    return;
  }
  if (redemption.mode === "per-date") {
    assertExactKeys(redemption, ["mode", "dates"], field);
    if (access.mode !== "dates") {
      invalidProfile(field, "per-date inclusion redemption requires date-based event access.");
    }
    const dates = validateEventDateList(redemption.dates, field + ".dates");
    const allowed = new Set(access.dates);
    if (dates.some((date) => !allowed.has(date))) {
      invalidProfile(field + ".dates", "Inclusion dates must be a subset of the signed event access dates.");
    }
    return;
  }
  if (redemption.mode === "per-session") {
    assertExactKeys(redemption, ["mode", "sessionIds"], field);
    if (access.mode !== "sessions") {
      invalidProfile(field, "per-session inclusion redemption requires session-based event access.");
    }
    const sessionIds = validateStringList(redemption.sessionIds, field + ".sessionIds", MAX_EVENT_SESSION_IDS, 256, true);
    const allowed = new Set(access.sessionIds);
    if (sessionIds.some((sessionId) => !allowed.has(sessionId))) {
      invalidProfile(field + ".sessionIds", "Inclusion sessions must be a subset of the signed event access sessions.");
    }
    return;
  }
  invalidProfile(field + ".mode", `${field}.mode must be once, per-date, or per-session.`);
}

function validateEventInclusions(
  value: unknown,
  field: string,
  access: { mode: "dates"; dates: readonly string[] } | { mode: "sessions"; sessionIds: readonly string[] },
): void {
  if (!Array.isArray(value) || value.length > MAX_EVENT_INCLUSIONS) {
    invalidProfile(field, `${field} must contain at most ${MAX_EVENT_INCLUSIONS} inclusions.`);
  }
  const ids = new Set<string>();
  for (const [index, item] of value.entries()) {
    const inclusionField = `${field}[${index}]`;
    const inclusion = record(item, inclusionField);
    assertExactKeys(inclusion, ["inclusionId", "itemRef", "quantity", "source", "redemption"], inclusionField);
    assertNonEmptyString(inclusion.inclusionId, inclusionField + ".inclusionId", 128);
    if (ids.has(inclusion.inclusionId)) invalidProfile(inclusionField + ".inclusionId", "Inclusion IDs must be unique within a ticket.");
    ids.add(inclusion.inclusionId);
    assertNonEmptyString(inclusion.itemRef, inclusionField + ".itemRef", 512);
    assertPositiveInteger(inclusion.quantity, inclusionField + ".quantity");
    if (inclusion.quantity > MAX_EVENT_INCLUSION_QUANTITY) {
      invalidProfile(inclusionField + ".quantity", `Inclusion quantity must not exceed ${MAX_EVENT_INCLUSION_QUANTITY}.`);
    }
    validateEventInclusionSource(inclusion.source, inclusionField + ".source");
    validateEventInclusionRedemption(inclusion.redemption, inclusionField + ".redemption", access);
  }
}

/** Validate the complete optional admission and inclusion entitlement shape. */
export function validateEventTicketEntitlementProfileData(value: unknown): asserts value is EventTicketEntitlementProfileData {
  const data = record(value, "profileData");
  assertExactKeys(
    data,
    ["eventId", "scheduleRevisionAtIssue", "admissionClass", "section", "gateId", "attendanceMode", "access", "partySize", "seatAssignments", "inclusions"],
    "profileData",
  );
  parseEventId(data.eventId);
  assertPositiveInteger(data.scheduleRevisionAtIssue, "profileData.scheduleRevisionAtIssue");
  for (const key of ["admissionClass", "section", "gateId"] as const) {
    if (data[key] !== undefined) assertNonEmptyString(data[key], `profileData.${key}`, 256);
  }
  if (data.attendanceMode !== "in-person" && data.attendanceMode !== "online" && data.attendanceMode !== "hybrid") {
    invalidProfile("profileData.attendanceMode", "attendanceMode must be in-person, online, or hybrid.");
  }
  const access = validateEventAccess(data.access, "profileData.access");
  assertPositiveInteger(data.partySize, "profileData.partySize");
  if (data.partySize > MAX_EVENT_PARTY_SIZE) {
    invalidProfile("profileData.partySize", `partySize must not exceed ${MAX_EVENT_PARTY_SIZE}.`);
  }
  if (data.seatAssignments !== undefined) {
    if (!Array.isArray(data.seatAssignments) ||
        data.seatAssignments.length !== data.partySize ||
        data.seatAssignments.length > MAX_EVENT_SEAT_ASSIGNMENTS) {
      invalidProfile("profileData.seatAssignments", "seatAssignments must contain exactly partySize unique seat references.");
    }
    const seats = new Set<string>();
    for (const [index, seat] of data.seatAssignments.entries()) {
      assertNonEmptyString(seat, `profileData.seatAssignments[${index}]`, 128);
      if (seats.has(seat)) invalidProfile("profileData.seatAssignments", "Seat assignments must be unique.");
      seats.add(seat);
    }
  }
  if (data.inclusions !== undefined) validateEventInclusions(data.inclusions, "profileData.inclusions", access);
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
