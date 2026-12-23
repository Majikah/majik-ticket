import { describe, expect, it } from "vitest";
import { parseEventId } from "../../src/core/identity/ids.js";
import { createDefaultTicketProfileRegistry } from "../../src/core/profiles/registry.js";
import {
  validateEventTicketProfileData,
} from "../../src/core/validation/profiles.js";
import type { EventTicketEntitlementProfileData } from "../../src/core/domain/profiles.js";

const eventId = parseEventId("123e4567-e89b-42d3-a456-426614174000");

const validEntitlement = (): EventTicketEntitlementProfileData => ({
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

describe("event-entry@1 entitlements", () => {
  it("accepts multi-day party admission and all inclusion sources", () => {
    expect(() => validateEventTicketProfileData(validEntitlement())).not.toThrow();
  });

  it.each(["in-person", "online", "hybrid"] as const)("accepts %s attendance", (attendanceMode) => {
    expect(() => validateEventTicketProfileData({ ...validEntitlement(), attendanceMode })).not.toThrow();
  });

  it("accepts session-scoped access and inclusions", () => {
    expect(() => validateEventTicketProfileData({
      ...validEntitlement(),
      access: { mode: "sessions", sessionIds: ["session-a", "session-b"] },
      seatAssignments: undefined,
      inclusions: [{
        inclusionId: "workshop-kit",
        itemRef: "catalog:workshop-kit",
        quantity: 2,
        source: { mode: "paid-addon", purchaseRef: "order-line:workshop" },
        redemption: { mode: "per-session", sessionIds: ["session-b"] },
      }],
    })).not.toThrow();
  });

  it.each([
    ["impossible calendar day", { access: { mode: "dates", timeZone: "Asia/Manila", dates: ["2027-02-29"] } }],
    ["unknown time zone", { access: { mode: "dates", timeZone: "Mars/Olympus", dates: ["2027-04-01"] } }],
    ["numeric offset instead of IANA zone", { access: { mode: "dates", timeZone: "+08:00", dates: ["2027-04-01"] } }],
    ["duplicate dates", { access: { mode: "dates", timeZone: "Asia/Manila", dates: ["2027-04-01", "2027-04-01"] } }],
    ["unsorted dates", { access: { mode: "dates", timeZone: "Asia/Manila", dates: ["2027-04-02", "2027-04-01"] } }],
    ["zero party size", { partySize: 0 }],
    ["party size above the maximum", { partySize: 10_001 }],
    ["legacy singular seat mixed with explicit assignments", { seat: "A-01" }],
    ["seat count mismatch", { partySize: 2, seatAssignments: ["A-01"] }],
    ["duplicate seats", { seatAssignments: ["A-01", "A-01", "A-03"] }],
    ["missing paid purchase reference", { inclusions: [{
      inclusionId: "addon", itemRef: "catalog:kit", quantity: 1,
      source: { mode: "paid-addon" }, redemption: { mode: "once" },
    }] }],
    ["inclusion quantity above the maximum", { inclusions: [{
      inclusionId: "too-many", itemRef: "catalog:kit", quantity: 1_000_001,
      source: { mode: "included" }, redemption: { mode: "once" },
    }] }],
    ["zero inclusion quantity", { inclusions: [{
      inclusionId: "zero", itemRef: "catalog:kit", quantity: 0,
      source: { mode: "included" }, redemption: { mode: "once" },
    }] }],
    ["duplicate inclusion IDs", { inclusions: [
      { inclusionId: "same", itemRef: "catalog:one", quantity: 1, source: { mode: "included" }, redemption: { mode: "once" } },
      { inclusionId: "same", itemRef: "catalog:two", quantity: 1, source: { mode: "giveaway" }, redemption: { mode: "once" } },
    ] }],
    ["date scope outside access", { inclusions: [{
      inclusionId: "outside", itemRef: "catalog:kit", quantity: 1,
      source: { mode: "included" }, redemption: { mode: "per-date", dates: ["2027-04-03"] },
    }] }],
    ["session scope with date access", { inclusions: [{
      inclusionId: "wrong-mode", itemRef: "catalog:kit", quantity: 1,
      source: { mode: "included" }, redemption: { mode: "per-session", sessionIds: ["session-a"] },
    }] }],
  ] as const)("rejects %s", (_name, patch) => {
    expect(() => validateEventTicketProfileData({ ...validEntitlement(), ...patch } as never)).toThrow();
  });

  it("requires the attendance mode, access allowlist, and party size together", () => {
    expect(() => validateEventTicketProfileData({
      eventId,
      scheduleRevisionAtIssue: 1,
      attendanceMode: "online",
    })).toThrow();
  });

  it("accepts the legacy event claim shape under event-entry@1", () => {
    expect(() => validateEventTicketProfileData({
      eventId,
      scheduleRevisionAtIssue: 1,
      admissionClass: "general",
      seat: "A-01",
    })).not.toThrow();
  });

  it("registers only event-entry@1 and rejects unsupported event-entry versions", () => {
    const registry = createDefaultTicketProfileRegistry();
    expect(registry.list().filter(({ id }) => id === "event-entry").map(({ version }) => version)).toEqual([1]);
    expect(() => registry.validate({ id: "event-entry", version: 1 }, validEntitlement())).not.toThrow();
    expect(() => registry.validate({ id: "event-entry", version: 2 }, {})).toThrow();
  });
});
