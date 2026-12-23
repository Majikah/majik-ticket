import { describe, expect, it } from "vitest";
import { Buffer } from "node:buffer";
import { HASH_ALGORITHM_ID, MajikHash } from "@majikah/majik-signature";
import { MajikMoney } from "@thezelijah/majik-money";
import { MajikTicket } from "../../../src/majik-ticket.js";
import { buildCanonicalTicketPayloadBytes } from "../../../src/protocol/v1/wire.js";
import { MAJIK_TICKET_ERROR, UnsupportedContainerVersionError, UnsupportedProtocolVersionError } from "../../../src/errors/errors.js";

type TicketJsonInput = Record<string, unknown> & {
  payload: Record<string, unknown>;
};

const makeJson = (): TicketJsonInput => ({
  format: "MJKTIX",
  protocolVersion: 1,
  containerVersion: 1,
  payload: {
    ticketId: "123e4567-e89b-42d3-a456-426614174000",
    authorityId: "authority-1",
    issuerId: "issuer-1",
    profile: { id: "event-entry", version: 1 },
    validity: {
      issuedAt: "2027-04-01T08:00:00.000Z",
      expiresAt: "2027-04-01T18:00:00.000Z",
    },
    usage: { mode: "single" },
    signingPolicy: {
      authoritySignerId: "event-owner",
      issuerSignerId: "box-office",
      authorityKeyId: "authority-key",
      issuerKeyId: "issuer-key",
      roster: {
        version: "roster-v1",
        digest: MajikHash.digest("roster", HASH_ALGORITHM_ID.SHA3_512).toJSON(),
      },
      requiredAlgorithms: ["pq:ml-dsa-87", "classic:ed25519"],
      staff: { mode: "none" },
    },
    holderPolicy: { mode: "bearer", acceptance: "none" },
    profileData: {
      scheduleRevisionAtIssue: 3,
      eventId: "123e4567-e89b-42d3-a456-426614174001",
    },
    extensions: [],
    transferPolicy: { mode: "non-transferable" },
  },
  metadata: { label: "Admission", counter: 4 },
});

describe("MJKTIX V1 JSON normalization", () => {
  it("normalizes a JSON object into the shared immutable unverified ticket model", () => {
    const sdk = new MajikTicket();
    const document = sdk.parseJSON(makeJson());

    expect(document.trustState).toBe("unverified");
    expect(document.ticketId).toBe("123e4567-e89b-42d3-a456-426614174000");
    expect(document.profile).toEqual({ id: "event-entry", version: 1, critical: true });
    expect((document.profileData as unknown as { eventId: string }).eventId).toBe("123e4567-e89b-42d3-a456-426614174001");
    expect(document.metadata).toEqual({ label: "Admission", counter: 4 });
  });

  it("round-trips the secondary JSON inspection shape without changing canonical payload bytes", () => {
    const sdk = new MajikTicket();
    const first = sdk.parseJSON(makeJson());
    const json = sdk.serializeJSON(first) as TicketJsonInput;
    const second = sdk.parseJSON(json);

    expect(json.format).toBe("MJKTIX");
    expect(json.payload.profile).toEqual({ id: "event-entry", version: 1, critical: true });
    expect((json.payload.signingPolicy as Record<string, unknown>).roster).toEqual({
      version: "roster-v1",
      digest: MajikHash.digest("roster", HASH_ALGORITHM_ID.SHA3_512).toJSON(),
    });
    expect(buildCanonicalTicketPayloadBytes(second.toData())).toEqual(
      buildCanonicalTicketPayloadBytes(first.toData()),
    );
  });

  it("parses strict JSON text through the same normalizer", () => {
    const sdk = new MajikTicket();
    const encoded = JSON.stringify(makeJson());
    expect(encoded).toBeDefined();
    const document = sdk.parseJSONText(encoded!);
    expect(buildCanonicalTicketPayloadBytes(document.toData())).toEqual(
      buildCanonicalTicketPayloadBytes(sdk.parseJSON(makeJson()).toData()),
    );
  });

  it("defaults omitted optional extension arrays to the canonical empty set", () => {
    const sdk = new MajikTicket();
    const input = makeJson();
    delete input.payload.extensions;
    const document = sdk.parseJSON(input);
    expect(document.extensions).toEqual([]);
    expect((sdk.serializeJSON(document) as TicketJsonInput).payload.extensions).toEqual([]);
  });

  it("normalizes unordered algorithm and extension sets", () => {
    const input = makeJson();
    input.payload.extensions = [
      { namespace: "zeta", name: "last", critical: false, value: { enabled: true } },
      { namespace: "alpha", name: "first", critical: false, value: 1 },
    ];
    const signingPolicy = input.payload.signingPolicy as Record<string, unknown>;
    signingPolicy.staff = { mode: "explicit", requiredSignerIds: ["zeta-staff", "alpha-staff"] };
    const sdk = new MajikTicket();
    const document = sdk.parseJSON(input);
    expect(document.extensions.map((extension) => extension.namespace)).toEqual(["alpha", "zeta"]);
    expect(document.signingPolicy.requiredAlgorithms).toEqual([
      "classic:ed25519",
      "pq:ml-dsa-87",
    ]);
    expect(document.signingPolicy.staff).toEqual({
      mode: "explicit",
      requiredSignerIds: ["alpha-staff", "zeta-staff"],
    });
    const inspected = sdk.serializeJSON(document) as TicketJsonInput;
    const inspectedPolicy = inspected.payload.signingPolicy as Record<string, unknown>;
    expect(inspectedPolicy.requiredAlgorithms).toEqual(["classic:ed25519", "pq:ml-dsa-87"]);
    expect(inspectedPolicy.staff).toEqual({
      mode: "explicit",
      requiredSignerIds: ["alpha-staff", "zeta-staff"],
    });
  });

  it("round-trips non-critical extension schema versions through the MJKTIX JSON inspection API", () => {
    const sdk = new MajikTicket();
    const input = makeJson();
    input.payload.extensions = [
      {
        namespace: "example.org",
        name: "legacy-v1",
        version: 1,
        critical: false,
        value: { enabled: true },
      },
      {
        namespace: "example.org",
        name: "next-v2",
        version: 2,
        critical: false,
        value: { enabled: false },
      },
    ];

    const first = sdk.parseJSON(input);
    expect(first.extensions.map((extension) => extension.version)).toEqual([1, 2]);

    const inspected = sdk.serializeJSON(first) as TicketJsonInput;
    expect(inspected.payload.extensions).toEqual(input.payload.extensions);

    const second = sdk.parseJSON(inspected);
    expect(second.extensions).toEqual(first.extensions);
    expect(buildCanonicalTicketPayloadBytes(second.toData())).toEqual(
      buildCanonicalTicketPayloadBytes(first.toData()),
    );
  });

  it("rejects extension schema versions that are not positive safe integers", () => {
    const sdk = new MajikTicket();
    const input = makeJson();
    input.payload.extensions = [{
      namespace: "example.org",
      name: "invalid-version",
      version: 0,
      critical: false,
      value: null,
    }];

    expect(() => sdk.parseJSON(input)).toThrow(
      expect.objectContaining({ code: MAJIK_TICKET_ERROR.INVALID_JSON }),
    );
  });

  it("rejects unknown critical extensions before JSON normalization can downgrade them", () => {
    const sdk = new MajikTicket();
    const input = makeJson();
    input.payload.extensions = [{
      namespace: "vendor.example",
      name: "gate-policy",
      critical: true,
      value: { requiresScan: true },
    }];

    expect(() => sdk.parseJSON(input)).toThrow(
      expect.objectContaining({ code: MAJIK_TICKET_ERROR.UNSUPPORTED_EXTENSION }),
    );

    input.payload.extensions = [{
      namespace: "vendor.example",
      name: "gate-policy",
      critical: false,
      value: { requiresScan: true },
    }];
    expect(sdk.parseJSON(input).extensions[0]?.critical).toBe(false);
  });

  it("rejects reusable-secret property names before interpreting a JSON ticket", () => {
    const sdk = new MajikTicket();
    const input = makeJson();
    input.metadata = { poster: { apiKey: "test-only-placeholder" } };

    expect(() => sdk.parseJSON(input)).toThrow(
      expect.objectContaining({ code: MAJIK_TICKET_ERROR.INVALID_JSON }),
    );
    expect(() => sdk.parseJSONText(JSON.stringify(input))).toThrow(
      expect.objectContaining({ code: MAJIK_TICKET_ERROR.INVALID_JSON }),
    );
  });

  it("round-trips typed event metadata through the MJKTIX JSON inspection API", () => {
    const sdk = new MajikTicket();
    const input = makeJson();
    input.metadata = {
      name: "Majik Dev Summit",
      startsAt: "2027-04-01T09:00:00.000Z",
      price: {
        __type: "MajikMoney",
        amount: "125000",
        currency: "PHP",
      },
      image: {
        type: "base64",
        mediaType: "image/png",
        data: "iVBORw0KGgo=",
      },
      venue: {
        name: "Convention Center",
        latitude: "14.5547",
        longitude: "121.0244",
      },
      track: "Cryptographic Infrastructure",
    };

    const document = sdk.parseJSON(input);
    expect(document.metadata?.price).toBeInstanceOf(MajikMoney);
    expect((document.metadata?.price as MajikMoney).toJSON()).toEqual({
      __type: "MajikMoney",
      amount: "125000",
      currency: "PHP",
    });
    expect(document.metadata?.image).toEqual({
      type: "base64",
      mediaType: "image/png",
      data: "iVBORw0KGgo=",
    });
    expect((document.metadata?.venue as { latitude: number }).latitude).toBe(14.5547);
    expect(document.metadata?.track).toBe("Cryptographic Infrastructure");

    const inspected = sdk.serializeJSON(document) as TicketJsonInput;
    expect(inspected.metadata).toEqual(input.metadata);
    const reparsed = sdk.parseJSON(inspected);
    expect((reparsed.metadata?.price as MajikMoney).toJSON().amount).toBe("125000");
    expect((reparsed.metadata?.venue as { longitude: number }).longitude).toBe(121.0244);
  });

  it("allows bounded Base64 image data up to the metadata byte ceiling in JSON text", () => {
    const sdk = new MajikTicket();
    const imageBytes = Buffer.alloc(62_000);
    imageBytes.set([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);
    const base64 = imageBytes.toString("base64");
    expect(Buffer.byteLength(base64, "utf8")).toBeGreaterThan(16_384);

    const input = makeJson();
    input.metadata = {
      name: "Large Poster Event",
      startsAt: "2027-04-01T09:00:00.000Z",
      image: { type: "base64", mediaType: "image/png", data: base64 },
    };
    const document = sdk.parseJSONText(JSON.stringify(input));
    expect((document.metadata?.image as { data: string }).data).toBe(base64);

    const output = sdk.serializeJSON(document) as TicketJsonInput;
    const inputMetadata = input.metadata as Record<string, unknown>;
    expect((output.metadata as Record<string, unknown>).image).toEqual(inputMetadata.image);
  });

  it("keeps display metadata outside the canonical signed payload", () => {
    const sdk = new MajikTicket();
    const firstInput = makeJson();
    const secondInput = makeJson();
    secondInput.metadata = { label: "Changed display label", counter: 99 };

    const first = sdk.parseJSON(firstInput);
    const second = sdk.parseJSON(secondInput);
    expect(buildCanonicalTicketPayloadBytes(second.toData())).toEqual(
      buildCanonicalTicketPayloadBytes(first.toData()),
    );
    expect(second.metadata).not.toEqual(first.metadata);
  });

  it("rejects duplicate JSON object member names before materialization", () => {
    const sdk = new MajikTicket();
    const text = '{"format":"MJKTIX","\\u0066ormat":"MJKTIX","protocolVersion":1,"containerVersion":1,"payload":{}}';
    expect(() => sdk.parseJSONText(text)).toThrow(
      expect.objectContaining({ code: MAJIK_TICKET_ERROR.INVALID_JSON }),
    );
  });

  it("rejects floating-point and exponent-form JSON numbers", () => {
    const sdk = new MajikTicket();
    const floatText = '{"format":"MJKTIX","protocolVersion":1,"containerVersion":1,"payload":{"amount":1.5}}';
    const exponentText = '{"format":"MJKTIX","protocolVersion":1,"containerVersion":1,"payload":{"amount":1e3}}';
    expect(() => sdk.parseJSONText(floatText)).toThrow(
      expect.objectContaining({ code: MAJIK_TICKET_ERROR.INVALID_JSON }),
    );
    expect(() => sdk.parseJSONText(exponentText)).toThrow(
      expect.objectContaining({ code: MAJIK_TICKET_ERROR.INVALID_JSON }),
    );
  });

  it("rejects accessors, sparse arrays, and class instances without invoking getters", () => {
    const sdk = new MajikTicket();
    const accessorInput = makeJson();
    let invoked = false;
    Object.defineProperty(accessorInput.payload.profileData as object, "custom", {
      enumerable: true,
      get() {
        invoked = true;
        return "must not be read";
      },
    });
    expect(() => sdk.parseJSON(accessorInput)).toThrow();
    expect(invoked).toBe(false);

    const sparseInput = makeJson();
    const sparse = new Array(1);
    (sparseInput.payload.profileData as Record<string, unknown>).custom = sparse;
    expect(() => sdk.parseJSON(sparseInput)).toThrow();

    const prototypeInput = makeJson();
    prototypeInput.metadata = new Date();
    expect(() => sdk.parseJSON(prototypeInput)).toThrow();
  });

  it("uses strict protocol and container dispatch for JSON documents", () => {
    const sdk = new MajikTicket();
    const protocolV2 = makeJson();
    protocolV2.protocolVersion = 2;
    expect(() => sdk.parseJSON(protocolV2)).toThrow(UnsupportedProtocolVersionError);

    const containerV2 = makeJson();
    containerV2.containerVersion = 2;
    expect(() => sdk.parseJSON(containerV2)).toThrow(UnsupportedContainerVersionError);
  });


  it("requires millisecond UTC timestamps across every built-in timestamp-bearing profile", () => {
    const sdk = new MajikTicket();
    const cases: Array<[string, Record<string, unknown>]> = [
      ["boarding", {
        carrierId: "carrier",
        journeyId: "journey",
        origin: "MNL",
        destination: "CEB",
        departureAt: "2027-04-01T08:00:00Z",
      }],
      ["reservation", {
        resourceId: "resource",
        startsAt: "2027-04-01T08:00:00Z",
        endsAt: "2027-04-01T18:00:00.000Z",
      }],
      ["claim", {
        itemRef: "item",
        collectionLocation: "desk",
        claimWindow: {
          startsAt: "2027-04-01T08:00:00Z",
          endsAt: "2027-04-01T18:00:00.000Z",
        },
      }],
      ["access-pass", {
        facilityId: "facility",
        zoneIds: ["main"],
        accessWindow: {
          startsAt: "2027-04-01T08:00:00Z",
          endsAt: "2027-04-01T18:00:00.000Z",
        },
      }],
    ];

    for (const [profileId, profileData] of cases) {
      const input = makeJson();
      input.payload.profile = { id: profileId, version: 1 };
      input.payload.profileData = profileData;
      expect(() => sdk.parseJSON(input)).toThrow();
    }
  });

  it("rejects undeclared claims in built-in profile versions", () => {
    const sdk = new MajikTicket();
    const input = makeJson();
    (input.payload.profileData as Record<string, unknown>).unregisteredClaim = "not part of event-entry v1";
    expect(() => sdk.parseJSON(input)).toThrow(
      expect.objectContaining({ code: MAJIK_TICKET_ERROR.INVALID_PROFILE_DATA }),
    );
  });

  it("rejects unsupported object properties represented only by JavaScript undefined", () => {
    const sdk = new MajikTicket();
    const input = makeJson();
    (input.payload.profileData as Record<string, unknown>).custom = undefined;
    expect(() => sdk.parseJSON(input)).toThrow();
  });
});
