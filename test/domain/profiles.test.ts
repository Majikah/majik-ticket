import { describe, expect, it } from "vitest";
import { parseEventId } from "../../src/core/identity/ids.js";
import {
  validateAccessPassProfileData,
  validateBoardingPassProfileData,
  validateClaimTicketProfileData,
  validateEventTicketProfileData,
  validateQueueTicketProfileData,
  validateReservationTicketProfileData,
} from "../../src/core/validation/profiles.js";

const eventId = parseEventId("123e4567-e89b-42d3-a456-426614174000");

describe("built-in profile validators", () => {
  it("validates event-entry data while requiring a UUIDv4 eventId", () => {
    expect(() => validateEventTicketProfileData({ eventId, scheduleRevisionAtIssue: 1 })).not.toThrow();
    expect(() => validateEventTicketProfileData({ eventId: "event-1", scheduleRevisionAtIssue: 1 })).toThrow();
  });

  it("validates queue, boarding, and reservation profile data", () => {
    expect(() => validateQueueTicketProfileData({ queueId: "q1", serviceId: "service" })).not.toThrow();
    expect(() => validateBoardingPassProfileData({
      carrierId: "carrier", journeyId: "j1", origin: "MNL", destination: "CEB", departureAt: "2027-04-01T09:00:00Z",
    })).not.toThrow();
    expect(() => validateReservationTicketProfileData({
      resourceId: "room-1", startsAt: "2027-04-01T09:00:00Z", endsAt: "2027-04-01T10:00:00Z",
    })).not.toThrow();
    expect(() => validateReservationTicketProfileData({
      resourceId: "room-1", startsAt: "2027-04-01T10:00:00Z", endsAt: "2027-04-01T09:00:00Z",
    })).toThrow();
  });

  it("validates claim and access windows and rejects duplicate zones", () => {
    expect(() => validateClaimTicketProfileData({
      itemRef: "order-1", collectionLocation: "desk-1",
      claimWindow: { startsAt: "2027-04-01T09:00:00Z", endsAt: "2027-04-01T10:00:00Z" },
    })).not.toThrow();
    expect(() => validateAccessPassProfileData({
      facilityId: "facility", zoneIds: ["north", "south"],
      accessWindow: { startsAt: "2027-04-01T09:00:00Z", endsAt: "2027-04-01T10:00:00Z" },
    })).not.toThrow();
    expect(() => validateAccessPassProfileData({
      facilityId: "facility", zoneIds: ["north", "north"],
      accessWindow: { startsAt: "2027-04-01T09:00:00Z", endsAt: "2027-04-01T10:00:00Z" },
    })).toThrow(/unique/);
  });
});
