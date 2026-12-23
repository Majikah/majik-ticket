import { describe, expect, it } from "vitest";
import { MajikTicket } from "../../src/core/majik-ticket.js";
import { MajikTicketIssuer } from "../../src/core/services/issuer.js";
import { MajikTicketVerifier } from "../../src/core/services/verifier.js";
import type { MajikTicketDocument } from "../../src/core/domain/ticket-document.js";
import type { TicketProtocolHandler } from "../../src/core/protocol/types.js";
import { encodeDeterministicCbor } from "../../src/core/cbor/deterministic-cbor.js";
import { MajikHash, HASH_ALGORITHM_ID } from "@majikah/majik-signature";
import {
  parseAuthorityId,
  parseAuthorityKeyId,
  parseEventId,
  parseIssuerId,
  parseSignerId,
} from "../../src/core/identity/ids.js";
import type { MajikTicketDraft } from "../../src/core/domain/draft.js";
import type { PendingTicket } from "../../src/core/domain/proofs.js";

describe("MajikTicket root orchestrator", () => {
  it("exposes the lifecycle façades and default V1 protocol/container", () => {
    const sdk = new MajikTicket();
    expect(sdk.protocols).toEqual([{ format: "MJKTIX", version: 1, containerVersion: 1 }]);
    expect(sdk.issuer).toBeInstanceOf(MajikTicketIssuer);
    expect(sdk.verifier).toBeInstanceOf(MajikTicketVerifier);
    expect(sdk.redeemer).toBeUndefined();
  });

  it("delegates to the exact registered protocol and container version", async () => {
    let parsed = 0;
    const handler: TicketProtocolHandler = {
      format: "MJKTIX",
      version: 7,
      containerVersion: 3,
      parse: () => {
        parsed += 1;
        return {} as MajikTicketDocument;
      },
      serialize: () => new Uint8Array([7]),
    };
    const sdk = new MajikTicket({ protocols: [handler] });
    const header = encodeDeterministicCbor(new Map<number, string | number>([
      [0, "MJKTIX"], [1, 7], [2, 3],
    ]));
    await sdk.parse(header);
    expect(parsed).toBe(1);
    expect(sdk.detectProtocol({ format: "MJKTIX", protocolVersion: 7, containerVersion: 3 }))
      .toEqual({ format: "MJKTIX", version: 7, containerVersion: 3 });
    await expect(sdk.serialize(
      { format: "MJKTIX", protocolVersion: 7 } as MajikTicketDocument,
      3,
    )).resolves.toEqual(new Uint8Array([7]));
  });

  it("requires an explicit container when multiple containers are registered for one protocol", async () => {
    const handler = (containerVersion: number): TicketProtocolHandler => ({
      format: "MJKTIX",
      version: 9,
      containerVersion,
      parse: () => ({} as MajikTicketDocument),
      serialize: () => new Uint8Array([containerVersion]),
    });
    const sdk = new MajikTicket({ protocols: [handler(1), handler(2)] });
    const document = { format: "MJKTIX", protocolVersion: 9 } as MajikTicketDocument;
    await expect(sdk.serialize(document)).rejects.toThrow(/specify a containerVersion/);
    await expect(sdk.serialize(document, 2)).resolves.toEqual(new Uint8Array([2]));
  });

  it("does not invoke accessors while inspecting untrusted protocol headers", () => {
    const sdk = new MajikTicket();
    let invoked = false;
    const input = Object.defineProperty({}, "format", {
      enumerable: true,
      get() { invoked = true; return "MJKTIX"; },
    });
    Object.defineProperty(input, "protocolVersion", { value: 1 });
    Object.defineProperty(input, "containerVersion", { value: 1 });
    expect(() => sdk.detectProtocol(input)).toThrow();
    expect(invoked).toBe(false);
  });

  it("rejects arrays, class instances, and unsafe/malformed version values", () => {
    const sdk = new MajikTicket();
    expect(() => sdk.detectProtocol([])).toThrow();
    expect(() => sdk.detectProtocol(new (class TicketHeader {
      format = "MJKTIX";
      protocolVersion = 1;
      containerVersion = 1;
    })())).toThrow();
    expect(() => sdk.detectProtocol({ format: "MJKTIX", protocolVersion: 0, containerVersion: 1 })).toThrow();
    expect(() => sdk.detectProtocol({ format: "MJKTIX", protocolVersion: 1.5, containerVersion: 1 })).toThrow();
  });
});


const SHORTCUT_PENDING: PendingTicket = {
  status: "pending",
  draft: {},
  collectedProofs: [],
  missingPurposes: [],
};

function commonShortcutInput() {
  return {
    authorityId: parseAuthorityId("shortcut-authority"),
    issuerId: parseIssuerId("shortcut-issuer"),
    validity: { expiresAt: "2027-06-30T23:59:59.999Z" },
    usage: { mode: "single" as const },
    signingPolicy: {
      authoritySignerId: parseSignerId("shortcut-authority-signer"),
      issuerSignerId: parseSignerId("shortcut-issuer-signer"),
      authorityKeyId: parseAuthorityKeyId("shortcut-authority-key"),
      issuerKeyId: parseAuthorityKeyId("shortcut-issuer-key"),
      roster: {
        version: "shortcut-roster-v1",
        digest: MajikHash.digest("shortcut-roster", HASH_ALGORITHM_ID.SHA3_512),
      },
      requiredAlgorithms: ["classic:ed25519", "pq:ml-dsa-87"] as const,
      staff: { mode: "none" as const },
    },
  };
}

function eventAttendanceInput() {
  return {
    ...commonShortcutInput(),
    profileData: {
      eventId: parseEventId("123e4567-e89b-42d3-a456-426614174101"),
      scheduleRevisionAtIssue: 1,
      access: {
        mode: "dates" as const,
        timeZone: "Asia/Manila",
        dates: ["2027-04-01"],
      },
      partySize: 2,
    },
  };
}

function builtInShortcutInputs() {
  const common = commonShortcutInput();
  return [
    {
      id: "event-entry",
      create: (sdk: MajikTicket) => sdk.createEventDraft({
        ...common,
        profileData: {
          eventId: parseEventId("123e4567-e89b-42d3-a456-426614174102"),
          scheduleRevisionAtIssue: 1,
        },
      }),
    },
    {
      id: "queue",
      create: (sdk: MajikTicket) => sdk.createQueueDraft({
        ...common,
        profileData: { queueId: "queue-1", serviceId: "service-1" },
      }),
    },
    {
      id: "boarding",
      create: (sdk: MajikTicket) => sdk.createBoardingPassDraft({
        ...common,
        profileData: {
          carrierId: "carrier-1",
          journeyId: "journey-1",
          origin: "MNL",
          destination: "CEB",
          departureAt: "2027-04-01T08:00:00.000Z",
        },
      }),
    },
    {
      id: "reservation",
      create: (sdk: MajikTicket) => sdk.createReservationDraft({
        ...common,
        profileData: {
          resourceId: "room-1",
          startsAt: "2027-04-01T08:00:00.000Z",
          endsAt: "2027-04-01T09:00:00.000Z",
        },
      }),
    },
    {
      id: "claim",
      create: (sdk: MajikTicket) => sdk.createClaimDraft({
        ...common,
        profileData: {
          itemRef: "catalog:item-1",
          collectionLocation: "counter-1",
          claimWindow: {
            startsAt: "2027-04-01T08:00:00.000Z",
            endsAt: "2027-04-01T17:00:00.000Z",
          },
        },
      }),
    },
    {
      id: "access-pass",
      create: (sdk: MajikTicket) => sdk.createAccessPassDraft({
        ...common,
        profileData: {
          facilityId: "facility-1",
          zoneIds: ["zone-a"],
          accessWindow: {
            startsAt: "2027-04-01T08:00:00.000Z",
            endsAt: "2027-04-01T17:00:00.000Z",
          },
        },
      }),
    },
  ] as const;
}

describe("MajikTicket profile creation shortcuts", () => {
  it("creates strongly typed drafts for all built-in profiles without requiring descriptors", () => {
    const sdk = new MajikTicket();
    const drafts = builtInShortcutInputs().map(({ create }) => create(sdk));

    expect(drafts.map((draft) => draft.profile)).toEqual([
      { id: "event-entry", version: 1 },
      { id: "queue", version: 1 },
      { id: "boarding", version: 1 },
      { id: "reservation", version: 1 },
      { id: "claim", version: 1 },
      { id: "access-pass", version: 1 },
    ]);
  });

  it.each([
    ["in-person", "createInPersonEventDraft"],
    ["online", "createOnlineEventDraft"],
    ["hybrid", "createHybridEventDraft"],
  ] as const)("creates an event draft with signed attendance mode %s", (mode, method) => {
    const sdk = new MajikTicket();
    const draft = sdk[method](eventAttendanceInput());

    expect(draft.profile).toEqual({ id: "event-entry", version: 1 });
    expect(draft.profileData).toMatchObject({
      attendanceMode: mode,
      eventId: "123e4567-e89b-42d3-a456-426614174101",
      partySize: 2,
    });
    expect(draft.metadata).toBeUndefined();
  });

  it("keeps signed attendance mode independent from display-only venue metadata", () => {
    const sdk = new MajikTicket();
    const metadata = {
      name: "Conference",
      startsAt: "2027-04-01T09:00:00.000Z",
      venue: { name: "Convention Center", city: "Makati", countryCode: "PH" },
    };

    const draft = sdk.createOnlineEventDraft({
      ...eventAttendanceInput(),
      metadata,
    });

    expect(draft.profileData).toMatchObject({ attendanceMode: "online" });
    expect(draft.metadata?.venue).toEqual(metadata.venue);
  });

  it("delegates every profile and event-format issuance shortcut to the configured issuer", async () => {
    const issuedDrafts: MajikTicketDraft[] = [];
    const issuer = new MajikTicketIssuer({
      issue: async (draft) => {
        issuedDrafts.push(draft);
        return SHORTCUT_PENDING;
      },
      collectSignature: async () => SHORTCUT_PENDING,
      finalize: async () => {
        throw new Error("Finalization is not part of a one-shot issue shortcut.");
      },
    });
    const sdk = new MajikTicket({ issuer });
    const common = commonShortcutInput();

    const issueCalls = [
      () => sdk.issueEvent({
        ...common,
        profileData: {
          eventId: parseEventId("123e4567-e89b-42d3-a456-426614174103"),
          scheduleRevisionAtIssue: 1,
        },
      }),
      () => sdk.issueQueue({
        ...common,
        profileData: { queueId: "queue-1", serviceId: "service-1" },
      }),
      () => sdk.issueBoardingPass({
        ...common,
        profileData: {
          carrierId: "carrier-1",
          journeyId: "journey-1",
          origin: "MNL",
          destination: "CEB",
          departureAt: "2027-04-01T08:00:00.000Z",
        },
      }),
      () => sdk.issueReservation({
        ...common,
        profileData: {
          resourceId: "room-1",
          startsAt: "2027-04-01T08:00:00.000Z",
          endsAt: "2027-04-01T09:00:00.000Z",
        },
      }),
      () => sdk.issueClaim({
        ...common,
        profileData: {
          itemRef: "catalog:item-1",
          collectionLocation: "counter-1",
          claimWindow: {
            startsAt: "2027-04-01T08:00:00.000Z",
            endsAt: "2027-04-01T17:00:00.000Z",
          },
        },
      }),
      () => sdk.issueAccessPass({
        ...common,
        profileData: {
          facilityId: "facility-1",
          zoneIds: ["zone-a"],
          accessWindow: {
            startsAt: "2027-04-01T08:00:00.000Z",
            endsAt: "2027-04-01T17:00:00.000Z",
          },
        },
      }),
      () => sdk.issueInPersonEvent(eventAttendanceInput()),
      () => sdk.issueOnlineEvent(eventAttendanceInput()),
      () => sdk.issueHybridEvent(eventAttendanceInput()),
    ];

    const results = await Promise.all(issueCalls.map((call) => call()));

    expect(results).toEqual(Array.from({ length: 9 }, () => SHORTCUT_PENDING));
    expect(issuedDrafts.map((draft) => draft.profile.id)).toEqual([
      "event-entry", "queue", "boarding", "reservation", "claim", "access-pass",
      "event-entry", "event-entry", "event-entry",
    ]);
    expect(issuedDrafts.slice(6).map((draft) =>
      (draft.profileData as { attendanceMode?: string }).attendanceMode,
    )).toEqual(["in-person", "online", "hybrid"]);
  });

  it("keeps issuance shortcuts explicit about an unavailable issuer", async () => {
    const sdk = new MajikTicket();

    await expect(sdk.issueQueue({
      ...commonShortcutInput(),
      profileData: { queueId: "queue-1", serviceId: "service-1" },
    })).rejects.toThrow(/ticket issuer issue/);
  });

  it("honors the orchestrator's configured profile registry", () => {
    const sdk = new MajikTicket({
      profiles: { validate: () => { throw new Error("registry sentinel"); } } as never,
    });

    expect(() => sdk.createQueueDraft({
      ...commonShortcutInput(),
      profileData: { queueId: "queue-1", serviceId: "service-1" },
    })).toThrow("registry sentinel");
  });
});
