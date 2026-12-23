import { describe, expect, it } from "vitest";
import { parseEventId } from "../../src/core/identity/ids.js";
import { createDefaultTicketProfileRegistry } from "../../src/core/profiles/registry.js";
import { validateEventTicketProfileData, validateEventTicketProfileDataV2 } from "../../src/core/validation/profiles.js";
import type { EventTicketProfileDataV2 } from "../../src/core/domain/profiles.js";

const eventId = parseEventId("123e4567-e89b-42d3-a456-426614174000");

const validV2 = (): EventTicketProfileDataV2 => ({
  eventId,
  scheduleRevisionAtIssue: 2,
  attendanceMode: "in-person",
  access: {
    mode: "dates",
    timeZone: "Asia/Manila",
    dates: ["2027-04-01", "2027-04-02"],
  },
  partySize: 3,
  admissionClass: "general",
  section: "A",
  gateId: "north",
  seatAssignments: ["A-01", "A-02", "A-03"],
  inclusions: [
    {
      inclusionId: "meal",
      itemRef: "catalog:meal-kit",
      quantity: 3,
      source: { mode: "included" },
      redemption: { mode: "per-date", dates: ["2027-04-01"] },
    },
    {
      inclusionId: "giveaway",
      itemRef: "catalog:welcome-pack",
      quantity: 1,
      source: { mode: "giveaway", campaignRef: "campaign:sponsor" },
      redemption: { mode: "once" },
    },
    {
      inclusionId: "workshop",
      itemRef: "catalog:workshop-kit",
      quantity: 1,
      source: { mode: "paid-addon", purchaseRef: "order-line:123" },
      redemption: { mode: "per-date", dates: ["2027-04-02"] },
    },
  ],
});

describe("event-entry@2 profile", () => {
  it("accepts a multi-day party ticket with included, giveaway, and paid add-on inclusions", () => {
    expect(() => validateEventTicketProfileDataV2(validV2())).not.toThrow();
  });

  it.each(["in-person", "online", "hybrid"] as const)(
    "accepts the %s attendance mode",
    (attendanceMode) => {
      expect(() => validateEventTicketProfileDataV2({
        ...validV2(),
        attendanceMode,
      })).not.toThrow();
    },
  );

  it("accepts selected-session access and per-session inclusions", () => {
    expect(() => validateEventTicketProfileDataV2({
      ...validV2(),
      access: { mode: "sessions", sessionIds: ["session-a", "session-b"] },
      inclusions: [{
        inclusionId: "workshop-kit",
        itemRef: "catalog:workshop-kit",
        quantity: 2,
        source: { mode: "paid-addon", purchaseRef: "order-line:workshop" },
        redemption: { mode: "per-session", sessionIds: ["session-b"] },
      }],
      seatAssignments: undefined,
    })).not.toThrow();
  });

  it.each([
    ["impossible calendar day", { access: { mode: "dates", timeZone: "Asia/Manila", dates: ["2027-02-29"] } }],
    ["unknown time zone", { access: { mode: "dates", timeZone: "Mars/Olympus", dates: ["2027-04-01"] } }],
    ["duplicate dates", { access: { mode: "dates", timeZone: "Asia/Manila", dates: ["2027-04-01", "2027-04-01"] } }],
    ["unsorted dates", { access: { mode: "dates", timeZone: "Asia/Manila", dates: ["2027-04-02", "2027-04-01"] } }],
    ["zero party size", { partySize: 0 }],
    ["seat count mismatch", { partySize: 2, seatAssignments: ["A-01"] }],
    ["duplicate seats", { seatAssignments: ["A-01", "A-01", "A-03"] }],
    ["missing paid purchase reference", { inclusions: [{
      inclusionId: "addon", itemRef: "catalog:kit", quantity: 1,
      source: { mode: "paid-addon" }, redemption: { mode: "once" },
    }] }],
    ["zero inclusion quantity", { inclusions: [{
      inclusionId: "zero", itemRef: "catalog:kit", quantity: 0,
      source: { mode: "included" }, redemption: { mode: "once" },
    }] }],
    ["duplicate inclusion identifiers", { inclusions: [
      { inclusionId: "same", itemRef: "catalog:one", quantity: 1, source: { mode: "included" }, redemption: { mode: "once" } },
      { inclusionId: "same", itemRef: "catalog:two", quantity: 1, source: { mode: "giveaway" }, redemption: { mode: "once" } },
    ] }],
    ["date scope outside access", { inclusions: [{
      inclusionId: "outside", itemRef: "catalog:kit", quantity: 1,
      source: { mode: "included" }, redemption: { mode: "per-date", dates: ["2027-04-03"] },
    }] }],
    ["session scope against date access", { inclusions: [{
      inclusionId: "wrong-mode", itemRef: "catalog:kit", quantity: 1,
      source: { mode: "included" }, redemption: { mode: "per-session", sessionIds: ["session-a"] },
    }] }],
  ] as const)("rejects %s", (_name, patch) => {
    expect(() => validateEventTicketProfileDataV2({
      ...validV2(),
      ...patch,
    } as never)).toThrow();
  });

  it("keeps event-entry@1 strict and rejects V2-only claims", () => {
    expect(() => validateEventTicketProfileData({
      eventId,
      scheduleRevisionAtIssue: 1,
      attendanceMode: "online",
    } as never)).toThrow();
  });

  it("registers V1 and V2 as separate profile versions", () => {
    const registry = createDefaultTicketProfileRegistry();
    expect(registry.list().filter((profile) => profile.id === "event-entry").map((profile) => profile.version))
      .toEqual([1, 2]);
    expect(() => registry.validate({ id: "event-entry", version: 1 }, validV2())).toThrow();
    expect(() => registry.validate({ id: "event-entry", version: 2 }, {
      eventId,
      scheduleRevisionAtIssue: 1,
    })).toThrow();
  });
});
