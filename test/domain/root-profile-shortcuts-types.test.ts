import { describe, expectTypeOf, it } from "vitest";
import type { TicketMetadata } from "../../src/core/domain/types.js";
import type { EventAttendanceDraftInput, TicketProfileDraftInput } from "../../src/core/domain/types.js";
import type { MajikTicketDraft } from "../../src/core/domain/draft.js";
import type { MajikTicket } from "../../src/core/majik-ticket.js";

type HasKey<T, K extends PropertyKey> = K extends keyof T ? true : false;

function queueDraftType(sdk: MajikTicket, input: TicketProfileDraftInput<"queue">) {
  return sdk.createQueueDraft(input);
}

function entitledEventDraftType(sdk: MajikTicket, input: EventAttendanceDraftInput) {
  return sdk.createHybridEventDraft(input);
}

function eventDraftWithMetadata(
  sdk: MajikTicket,
  input: TicketProfileDraftInput<"event-entry", TicketMetadata>,
) {
  return sdk.createEventDraft(input);
}

describe("root profile creation shortcut TypeScript contract", () => {
  it("omits the profile descriptor from profile-specific and attendance-format inputs", () => {
    expectTypeOf<HasKey<TicketProfileDraftInput<"queue">, "profile">>().toEqualTypeOf<false>();
    expectTypeOf<HasKey<EventAttendanceDraftInput, "profile">>().toEqualTypeOf<false>();
    expectTypeOf<HasKey<EventAttendanceDraftInput["profileData"], "attendanceMode">>().toEqualTypeOf<false>();
  });

  it("retains concrete profile and metadata types in draft results", () => {
    expectTypeOf(queueDraftType).returns.toEqualTypeOf<MajikTicketDraft<"queue">>();
    expectTypeOf(entitledEventDraftType).returns.toEqualTypeOf<MajikTicketDraft<"event-entry">>();
    expectTypeOf(eventDraftWithMetadata).returns.toEqualTypeOf<MajikTicketDraft<"event-entry", TicketMetadata>>();
  });
});
