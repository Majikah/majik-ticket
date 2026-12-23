import { describe, expectTypeOf, it } from "vitest";
import type {
  EventTicketEntitlementProfileData,
  EventTicketProfileData,
} from "../../src/core/domain/profiles.js";
import type { EventMetadata } from "../../src/core/domain/metadata.js";
import type { TicketDraftInput } from "../../src/core/domain/types.js";
import type { MajikTicketDraft } from "../../src/core/domain/draft.js";
import { MajikTicketFactory } from "../../src/core/services/factory.js";

type EventInput = TicketDraftInput<"event-entry", never>;
type EntitledEventInput = Omit<EventInput, "profileData"> & {
  readonly profileData: EventTicketEntitlementProfileData;
};

function createLegacyEventDraft(
  factory: MajikTicketFactory,
  input: EventInput,
): MajikTicketDraft<"event-entry", never> {
  return factory.createDraft<"event-entry", never>(input);
}

function createEntitledEventDraft(
  factory: MajikTicketFactory,
  input: EntitledEventInput,
): MajikTicketDraft<"event-entry", never> {
  return factory.createDraft<"event-entry", never>(input);
}

function inferEventEntryVersionOne(
  factory: MajikTicketFactory,
  input: Omit<EntitledEventInput, "profile">,
): MajikTicketDraft<"event-entry", never> {
  return factory.createDraft<"event-entry", never>({
    ...input,
    profile: { id: "event-entry", version: 1 },
  });
}

describe("event-entry@1 TypeScript contract", () => {
  it("keeps legacy and explicit entitlement claims under one profile version", () => {
    expectTypeOf<EventInput["profile"]["version"]>().toEqualTypeOf<1>();
    expectTypeOf<EventInput["profileData"]>().toEqualTypeOf<EventTicketProfileData>();
    expectTypeOf<EntitledEventInput["profileData"]>().toEqualTypeOf<EventTicketEntitlementProfileData>();
    expectTypeOf(createLegacyEventDraft).returns.toEqualTypeOf<MajikTicketDraft<"event-entry", never>>();
    expectTypeOf(createEntitledEventDraft).returns.toEqualTypeOf<MajikTicketDraft<"event-entry", never>>();
    expectTypeOf(inferEventEntryVersionOne).returns.toEqualTypeOf<MajikTicketDraft<"event-entry", never>>();
  });

  it("supports online as a first-class display-only event venue value", () => {
    expectTypeOf<EventMetadata["venue"]>().toEqualTypeOf<
      import("../../src/core/domain/metadata.js").EventVenue | undefined
    >();
    const metadata: EventMetadata = {
      name: "Virtual Event",
      startsAt: "2027-04-01T09:00:00.000Z",
      venue: "online",
    };
    expectTypeOf(metadata.venue).toEqualTypeOf<
      "online" | import("../../src/core/domain/metadata.js").EventVenueAddress | undefined
    >();
  });
});
