import { describe, expectTypeOf, it } from "vitest";
import type {
  EventTicketProfileData,
  EventTicketProfileDataV2,
} from "../../src/core/domain/profiles.js";
import type { EventMetadata } from "../../src/core/domain/metadata.js";
import type { TicketDraftInput } from "../../src/core/domain/types.js";
import type { MajikTicketDraft } from "../../src/core/domain/draft.js";
import { MajikTicketFactory } from "../../src/core/services/factory.js";

type V1Input = TicketDraftInput<"event-entry", never, 1>;
type V2Input = TicketDraftInput<"event-entry", never, 2>;

function createV1(factory: MajikTicketFactory, input: V1Input): MajikTicketDraft<"event-entry", never, 1> {
  return factory.createDraft(input);
}
function createV2(factory: MajikTicketFactory, input: V2Input): MajikTicketDraft<"event-entry", never, 2> {
  return factory.createDraft(input);
}

function inferLiteralV1(
  factory: MajikTicketFactory,
  input: Omit<V1Input, "profile">,
): MajikTicketDraft<"event-entry", never, 1> {
  return factory.createDraft({ ...input, profile: { id: "event-entry", version: 1 } });
}

function inferLiteralV2(
  factory: MajikTicketFactory,
  input: Omit<V2Input, "profile">,
): MajikTicketDraft<"event-entry", never, 2> {
  return factory.createDraft({ ...input, profile: { id: "event-entry", version: 2 } });
}

describe("event-entry versioned TypeScript contract", () => {
  it("keeps V1 profile data separate from V2 entitlements", () => {
    expectTypeOf<V1Input["profileData"]>().toEqualTypeOf<EventTicketProfileData>();
    expectTypeOf<V2Input["profileData"]>().toEqualTypeOf<EventTicketProfileDataV2>();
    expectTypeOf(createV1).returns.toEqualTypeOf<MajikTicketDraft<"event-entry", never, 1>>();
    expectTypeOf(createV2).returns.toEqualTypeOf<MajikTicketDraft<"event-entry", never, 2>>();
    expectTypeOf(inferLiteralV1).returns.toEqualTypeOf<MajikTicketDraft<"event-entry", never, 1>>();
    expectTypeOf(inferLiteralV2).returns.toEqualTypeOf<MajikTicketDraft<"event-entry", never, 2>>();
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
    expectTypeOf(metadata.venue).toEqualTypeOf<"online" | import("../../src/core/domain/metadata.js").EventVenueAddress | undefined>();
  });
});
