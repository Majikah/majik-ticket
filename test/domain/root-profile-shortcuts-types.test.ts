import { describe, expectTypeOf, it } from "vitest";
import type { TicketMetadata, EventAttendanceDraftInput, TicketProfileDraftInput } from "../../src/core/domain/types.js";
import type { MajikTicketDraft } from "../../src/core/domain/draft.js";
import type { PendingTicket } from "../../src/core/domain/proofs.js";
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

function queueIssuanceType(sdk: MajikTicket, input: TicketProfileDraftInput<"queue">) {
  return sdk.issueQueue(input);
}

function onlineEventIssuanceType(sdk: MajikTicket, input: EventAttendanceDraftInput) {
  return sdk.issueOnlineEvent(input);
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
    expectTypeOf(queueIssuanceType).returns.toEqualTypeOf<Promise<PendingTicket>>();
    expectTypeOf(onlineEventIssuanceType).returns.toEqualTypeOf<Promise<PendingTicket>>();
  });
});
