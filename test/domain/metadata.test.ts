import { describe, expect, expectTypeOf, it } from "vitest";
import { MajikMoney } from "@thezelijah/majik-money";
import type {
  EventMetadata,
  FinalizedTicketData,
  TicketDocumentData,
  TicketDraftInput,
  TicketDraftSnapshot,
  TicketMetadata,
} from "../../src/core/domain/types.js";
import type { MajikTicketDraft } from "../../src/core/domain/draft.js";
import {
  EventTicket,
  MajikTicketDocument,
  projectTicketProfile,
} from "../../src/core/domain/ticket-document.js";
import { MajikTicketFactory } from "../../src/core/services/factory.js";
import { cloneTicketMetadata } from "../../src/core/validation/metadata.js";

type ConferenceMetadata = {
  readonly track: string;
  readonly speakers: readonly string[];
  readonly registrationDesk?: string;
};

type ConferenceEventMetadata = EventMetadata<ConferenceMetadata>;

const eventMetadata: ConferenceEventMetadata = {
  name: "Majik Dev Summit",
  startsAt: "2027-04-01T09:00:00.000Z",
  endsAt: "2027-04-01T18:00:00.000Z",
  timeZone: "Asia/Manila",
  color: "#EA7F05",
  price: MajikMoney.fromMajor("1250.00", "PHP"),
  venue: {
    name: "Convention Center",
    street: "Main Avenue",
    area: "Business District",
    city: "Makati",
    state: "Metro Manila",
    postalCode: "1200",
    country: "Philippines",
    countryCode: "PH",
    latitude: 14.5547,
    longitude: 121.0244,
  },
  image: {
    type: "binary",
    mediaType: "image/png",
    data: new Uint8Array([0x89, 0x50, 0x4e, 0x47]),
  },
  displayReference: "General Admission",
  websiteUrl: "https://example.test/events/majik-dev-summit",
  metadataRefreshUrl: "https://metadata.example.test/events/majik-dev-summit",
  description: "A developer conference.",
  organizer: { name: "Majikah" },
  track: "Cryptographic Infrastructure",
  speakers: ["Speaker One", "Speaker Two"],
  registrationDesk: "North Entrance",
};

function createTypedDraft(
  factory: MajikTicketFactory,
  input: TicketDraftInput<"event-entry", ConferenceEventMetadata>,
): MajikTicketDraft<"event-entry", ConferenceEventMetadata> {
  return factory.createDraft(input);
}

function projectTypedDocument(
  document: MajikTicketDocument<"event-entry", ConferenceEventMetadata>,
) {
  return projectTicketProfile(document);
}

function createTypedEventTicket(
  data: TicketDocumentData<"event-entry", ConferenceEventMetadata>,
): EventTicket<ConferenceEventMetadata> {
  return new EventTicket(data);
}

type TypedSnapshot = TicketDraftSnapshot<"event-entry", ConferenceEventMetadata>;
type TypedFinalizedData = FinalizedTicketData<"event-entry", ConferenceEventMetadata>;

describe("ticket display metadata type contract", () => {
  it("detaches mutable metadata bytes and recreates MajikMoney values", () => {
    const money = MajikMoney.fromMajor("12.34", "PHP");
    const bytes = new Uint8Array([1, 2, 3]);
    const snapshot = cloneTicketMetadata({ amount: money, imageBytes: bytes });

    expect(snapshot).toBeDefined();
    expect(snapshot!.amount).not.toBe(money);
    expect((snapshot!.amount as MajikMoney).toJSON()).toEqual(money.toJSON());
    expect(Object.isFrozen(snapshot!.amount)).toBe(true);
    expect(snapshot!.imageBytes).not.toBe(bytes);

    bytes[0] = 255;
    expect((snapshot!.imageBytes as Uint8Array)[0]).toBe(1);
  });

  it("supports built-in event fields and flattened application-defined fields", () => {
    expect(eventMetadata.name).toBe("Majik Dev Summit");
    expect(eventMetadata.price?.toString()).toBe("1250.00 PHP");
    expect(eventMetadata.track).toBe("Cryptographic Infrastructure");
    expect(eventMetadata.speakers).toHaveLength(2);
  });

  it("preserves the custom metadata type through draft and document APIs", () => {
    expectTypeOf<ConferenceEventMetadata>().toExtend<TicketMetadata>();
    expectTypeOf(createTypedDraft).returns.toEqualTypeOf<
      MajikTicketDraft<"event-entry", ConferenceEventMetadata>
    >();
    expectTypeOf(projectTypedDocument).returns.toEqualTypeOf<
      MajikTicketDocument<"event-entry", ConferenceEventMetadata>
    >();
    expectTypeOf(createTypedEventTicket).returns.toEqualTypeOf<
      EventTicket<ConferenceEventMetadata>
    >();
    expectTypeOf<TypedSnapshot["metadata"]>().toEqualTypeOf<
      ConferenceEventMetadata | undefined
    >();
    expectTypeOf<TypedFinalizedData["metadata"]>().toEqualTypeOf<
      ConferenceEventMetadata | undefined
    >();
  });
});
