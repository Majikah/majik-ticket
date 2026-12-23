import { describe, expect, it } from "vitest";
import { HASH_ALGORITHM_ID, MajikHash } from "@majikah/majik-signature";
import {
  parseAuthorityId, parseAuthorityKeyId, parseEventId, parseIssuerId,
  parseSignerId, parseTicketId,
} from "../../../src/identity/ids.js";
import type { TicketDocumentData } from "../../../src/domain/types.js";
import {
  buildCanonicalTicketPayloadBytes, buildCanonicalTicketPayloadDigest,
  parseMajikTicketV1, serializeMajikTicketV1,
} from "../../../src/protocol/v1/wire.js";
import { decodeDeterministicCbor, encodeDeterministicCbor } from "../../../src/cbor/deterministic-cbor.js";
import type { DeterministicCborValue } from "../../../src/cbor/deterministic-cbor.js";
import { MAJIK_TICKET_ERROR } from "../../../src/errors/errors.js";

const data = (): TicketDocumentData<"event-entry"> => ({
  format: "MJKTIX",
  protocolVersion: 1,
  ticketId: parseTicketId("123e4567-e89b-42d3-a456-426614174000"),
  authorityId: parseAuthorityId("authority-1"),
  issuerId: parseIssuerId("issuer-1"),
  profile: { id: "event-entry", version: 1 },
  profileData: {
    eventId: parseEventId("123e4567-e89b-42d3-a456-426614174001"),
    scheduleRevisionAtIssue: 3,
  },
  validity: { issuedAt: "2027-04-01T08:00:00.000Z", expiresAt: "2027-04-01T18:00:00.000Z" },
  usage: { mode: "single" },
  signingPolicy: {
    authoritySignerId: parseSignerId("event-owner"),
    issuerSignerId: parseSignerId("box-office"),
    authorityKeyId: parseAuthorityKeyId("authority-key"),
    issuerKeyId: parseAuthorityKeyId("issuer-key"),
    roster: { version: "roster-v1", digest: MajikHash.digest("roster", HASH_ALGORITHM_ID.SHA3_512) },
    requiredAlgorithms: ["classic:ed25519", "pq:ml-dsa-87"],
    staff: { mode: "none" },
  },
  holderPolicy: { mode: "bearer", acceptance: "none" },
  extensions: [],
  transferPolicy: { mode: "non-transferable" },
  metadata: { label: "Admission", counter: 4 },
});

describe("MJKTIX V1 wire mapping", () => {

  it("matches the canonical payload golden vector", () => {
    const input = data();
    const transcript = buildCanonicalTicketPayloadBytes(input);
    const prefixLength = new TextEncoder().encode("MajikTicket/MJKTIX/V1/payload").byteLength + 1;
    const payload = transcript.slice(prefixLength);
    const hex = (bytes: Uint8Array) =>
      Array.from(bytes, (byte) => byte.toString(16).padStart(2, "0")).join("");

    expect(hex(payload)).toBe(
      "ad006e4d4a4b5449582d5041594c4f414401010250123e4567e89b42d3a456426614174000036b617574686f726974792d3104686973737565722d3105a3006b6576656e742d656e747279010102f506a2007818323032372d30342d30315430383a30303a30302e3030305a027818323032372d30342d30315431383a30303a30302e3030305a07a1006673696e676c6508a8006b6576656e742d6f776e6572016a626f782d6f6666696365026d617574686f726974792d6b6579036a6973737565722d6b65790469726f737465722d763105a263616c676d686173683a736861332d35313264686173685840e6ae7699a71f8472fb3689d9929fb53b115c1c2f243d813f0fe4045136a52d066a3564a312016c98fe9be9c98f8206eec55706c2ad7acfe02d08e68219423e4c06826f636c61737369633a656432353531396c70713a6d6c2d6473612d383707a100646e6f6e6509a2006662656172657201646e6f6e650aa2676576656e74496450123e4567e89b42d3a456426614174001777363686564756c655265766973696f6e41744973737565030b800ca100706e6f6e2d7472616e7366657261626c65",
    );
    expect(buildCanonicalTicketPayloadDigest(input).toJSON().hash).toBe(
      "b8b6d2b8d47e3491eabd9ac492becd59a16568bf64aca8245fc53d769b8b036ca3649256e6856085914efd91a60587e1328be62e74fcd449a458b7c7ac4df707",
    );
  });

  it("builds the canonical domain-separated payload transcript and digest", () => {
    const input = data();
    const bytes = buildCanonicalTicketPayloadBytes(input);
    const implicitV1 = buildCanonicalTicketPayloadBytes({
      ...input,
      extensions: [{ namespace: "example.org", name: "same", critical: false, value: { enabled: true } }],
    });
    const explicitV1 = buildCanonicalTicketPayloadBytes({
      ...input,
      extensions: [{ namespace: "example.org", name: "same", version: 1, critical: false, value: { enabled: true } }],
    });
    expect(explicitV1).toEqual(implicitV1);

    const prefix = new Uint8Array([...new TextEncoder().encode("MajikTicket/MJKTIX/V1/payload"), 0]);
    expect(bytes.slice(0, prefix.length)).toEqual(prefix);
    const payload = decodeDeterministicCbor(bytes.slice(prefix.length)) as Map<number, unknown>;
    expect(payload.get(0)).toBe("MJKTIX-PAYLOAD");
    expect(payload.get(1)).toBe(1);
    expect(payload.get(2)).toEqual(Uint8Array.from([
      0x12,0x3e,0x45,0x67,0xe8,0x9b,0x42,0xd3,0xa4,0x56,0x42,0x66,0x14,0x17,0x40,0x00,
    ]));
    expect(buildCanonicalTicketPayloadDigest(input).equals(
      MajikHash.digest(bytes, HASH_ALGORITHM_ID.SHA3_512),
    )).toBe(true);
  });

  it("binds extension criticality into the canonical signed payload digest", () => {
    const extension = {
      namespace: "vendor.example",
      name: "gate-policy",
      critical: false,
      value: { requiresScan: true },
    };
    const document = { ...data(), extensions: [extension] };
    const transcript = buildCanonicalTicketPayloadBytes(document);
    const domain = new TextEncoder().encode("MajikTicket/MJKTIX/V1/payload");
    const prefix = new Uint8Array(domain.byteLength + 1);
    prefix.set(domain);
    const payload = decodeDeterministicCbor(transcript.slice(prefix.byteLength)) as Map<number, DeterministicCborValue>;
    const extensionMap = (payload.get(11) as Array<Map<number, DeterministicCborValue>>)[0]!;

    const nonCriticalPayload = encodeDeterministicCbor(payload);
    extensionMap.set(2, true);
    const criticalPayload = encodeDeterministicCbor(payload);
    expect(criticalPayload).not.toEqual(nonCriticalPayload);

    const criticalTranscript = new Uint8Array(prefix.byteLength + criticalPayload.byteLength);
    criticalTranscript.set(prefix);
    criticalTranscript.set(criticalPayload, prefix.byteLength);
    const criticalDigest = MajikHash.digest(criticalTranscript, HASH_ALGORITHM_ID.SHA3_512);
    expect(criticalDigest.toJSON()).not.toEqual(buildCanonicalTicketPayloadDigest(document).toJSON());

    extensionMap.set(2, false);
    expect(encodeDeterministicCbor(payload)).toEqual(nonCriticalPayload);
    expect(() => buildCanonicalTicketPayloadBytes({
      ...document,
      extensions: [{ ...extension, critical: true }],
    })).toThrow(expect.objectContaining({ code: MAJIK_TICKET_ERROR.UNSUPPORTED_EXTENSION }));
    expect(() => serializeMajikTicketV1({
      ...document,
      extensions: [{ ...extension, critical: true }],
    })).toThrow(expect.objectContaining({ code: MAJIK_TICKET_ERROR.UNSUPPORTED_EXTENSION }));
  });

  it("rejects reusable-secret field names in extension and metadata serialization", () => {
    expect(() => buildCanonicalTicketPayloadBytes({
      ...data(),
      extensions: [{
        namespace: "vendor.example",
        name: "public-config",
        critical: false,
        value: { nested: { privateKey: "test-only-placeholder" } },
      }],
    })).toThrow(/private or reusable secret material/);

    expect(() => buildCanonicalTicketPayloadBytes({
      ...data(),
      metadata: { imageCaption: { accessToken: "test-only-placeholder" } } as never,
    })).toThrow(/private or reusable secret material/);
  });

  it("encodes the event profile UUID as bytes and canonically orders profile claims", () => {
    const bytes = buildCanonicalTicketPayloadBytes(data());
    const prefix = new Uint8Array([...new TextEncoder().encode("MajikTicket/MJKTIX/V1/payload"), 0]);
    const payload = decodeDeterministicCbor(bytes.slice(prefix.length)) as Map<number, unknown>;
    const profileData = payload.get(10) as Map<string, unknown>;
    expect(profileData.get("eventId")).toBeInstanceOf(Uint8Array);
    expect([...profileData.keys()]).toEqual(["eventId", "scheduleRevisionAtIssue"]);
  });

  it("omits undefined optional profile claims from the canonical wire payload", () => {
    const input = data();
    const profileData = {
      ...input.profileData,
      admissionClass: undefined,
    };
    const bytes = buildCanonicalTicketPayloadBytes({
      ...input,
      profileData,
    } as unknown as TicketDocumentData);
    const prefix = new Uint8Array([...new TextEncoder().encode("MajikTicket/MJKTIX/V1/payload"), 0]);
    const payload = decodeDeterministicCbor(bytes.slice(prefix.length)) as Map<number, unknown>;
    const claims = payload.get(10) as Map<string, unknown>;
    expect(claims.has("admissionClass")).toBe(false);
  });

  it("keeps implicit V1 extension bytes compatible and encodes later extension versions explicitly", () => {
    const input = data();
    const bytes = buildCanonicalTicketPayloadBytes({
      ...input,
      extensions: [
        { namespace: "example.org", name: "v1", critical: false, value: { enabled: true } },
        { namespace: "example.org", name: "v2", version: 2, critical: false, value: { enabled: false } },
      ],
    });
    const prefix = new Uint8Array([...new TextEncoder().encode("MajikTicket/MJKTIX/V1/payload"), 0]);
    const payload = decodeDeterministicCbor(bytes.slice(prefix.length)) as Map<number, unknown>;
    const extensions = payload.get(11) as Map<number, unknown>[];
    const v1 = extensions[0]!;
    const v2 = extensions[1]!;
    expect(v1.size).toBe(4);
    expect(v1.has(4)).toBe(false);
    expect(v2.get(3)).toBe(2);
    expect(v2.has(4)).toBe(true);
  });

  it("rejects cyclic extension JSON values rather than recursing indefinitely", () => {
    const input = data();
    const cyclic: Record<string, unknown> = {};
    cyclic.self = cyclic;
    expect(() => buildCanonicalTicketPayloadBytes({
      ...input,
      extensions: [{
        namespace: "test",
        name: "cyclic-value",
        critical: false,
        value: cyclic as never,
      }],
    })).toThrow(/cycles/);
  });


  it("rejects duplicate keys, non-shortest encodings, and trailing CBOR at the ticket boundary", () => {
    const duplicateOuterKey = Uint8Array.of(0xa2, 0x00, 0x00, 0x00, 0x00);
    expect(() => parseMajikTicketV1(duplicateOuterKey)).toThrow(
      expect.objectContaining({ code: MAJIK_TICKET_ERROR.INVALID_CBOR }),
    );

    const nonShortest = Uint8Array.of(0xa1, 0x00, 0x18, 0x01);
    expect(() => parseMajikTicketV1(nonShortest)).toThrow(
      expect.objectContaining({ code: MAJIK_TICKET_ERROR.INVALID_CBOR }),
    );

    const header = encodeDeterministicCbor(new Map<number, unknown>([
      [0, "MJKTIX"], [1, 1], [2, 1],
    ]) as never);
    const trailing = new Uint8Array(header.byteLength + 1);
    trailing.set(header);
    trailing[trailing.byteLength - 1] = 0;
    expect(() => parseMajikTicketV1(trailing)).toThrow(
      expect.objectContaining({ code: MAJIK_TICKET_ERROR.INVALID_CBOR }),
    );
  });

  it("rejects unknown outer fields before interpreting the payload", () => {
    const unknownOuterField = encodeDeterministicCbor(new Map<number, unknown>([
      [0, "MJKTIX"],
      [1, 1],
      [2, 1],
      [3, new Map()],
      [4, new Map()],
      [6, true],
    ]) as never);
    expect(() => parseMajikTicketV1(unknownOuterField)).toThrow(
      expect.objectContaining({ code: MAJIK_TICKET_ERROR.INVALID_CBOR }),
    );
  });

  it("requires a complete proof bundle before writing a finalized .mjktix document", () => {
    expect(() => serializeMajikTicketV1(data())).toThrow(
      expect.objectContaining({ code: MAJIK_TICKET_ERROR.MISSING_REQUIRED_SIGNATURE }),
    );
  });

  it("rejects unsupported protocol/container versions without fallback", () => {
    const protocolV2 = encodeDeterministicCbor(new Map<number, unknown>([
      [0, "MJKTIX"], [1, 2], [2, 1], [3, new Map()], [4, new Map()],
    ]) as never);
    expect(() => parseMajikTicketV1(protocolV2)).toThrow(
      expect.objectContaining({ code: MAJIK_TICKET_ERROR.UNSUPPORTED_PROTOCOL_VERSION }),
    );
    const containerV2 = encodeDeterministicCbor(new Map<number, unknown>([
      [0, "MJKTIX"], [1, 1], [2, 2], [3, new Map()], [4, new Map()],
    ]) as never);
    expect(() => parseMajikTicketV1(containerV2)).toThrow(
      expect.objectContaining({ code: MAJIK_TICKET_ERROR.UNSUPPORTED_CONTAINER_VERSION }),
    );
  });
});
interface GoldenPayloadVector {
  readonly name: string;
  readonly document: TicketDocumentData;
  readonly expectedDigest: string;
}

const withOverrides = (overrides: Record<string, unknown>): TicketDocumentData =>
  ({ ...data(), ...overrides }) as unknown as TicketDocumentData;

const goldenHolderFingerprint = "AAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAA=";

const goldenPayloadVectors: readonly GoldenPayloadVector[] = [
  {
    name: "event-entry-complete",
    document: withOverrides({
      profileData: {
        eventId: parseEventId("123e4567-e89b-42d3-a456-426614174001"),
        scheduleRevisionAtIssue: 3,
        admissionClass: "standard",
        section: "orchestra",
        seat: "A-12",
        gateId: "north",
      },
    }),
    expectedDigest: "21a2f8869b4a49e749ad403bad0591787b53502208ddc6aad6eb7ac83b1ff5be47c32d1d6aafd82af147227ed84828ef5b7c9ed7ca2f517f14c02ca01fdb8bb8",
  },
  {
    name: "queue-complete",
    document: withOverrides({
      profile: { id: "queue", version: 1 },
      profileData: {
        queueId: "queue-general",
        serviceId: "counter-1",
        claimNumber: "Q-042",
        priorityClass: "priority",
      },
    }),
    expectedDigest: "4a244309c75e616dc6c2f089f64658f8fd5623d9a9eb466d3a2d33c77d7e30c396edf53c0b4a6acffeafbcb9c86dfb449a80abf3b72a7f266037e519f37d2062",
  },
  {
    name: "boarding-complete",
    document: withOverrides({
      profile: { id: "boarding", version: 1 },
      profileData: {
        carrierId: "carrier-1",
        journeyId: "journey-1",
        origin: "MNL",
        destination: "CEB",
        departureAt: "2027-04-01T10:00:00.000Z",
        seat: "12A",
        boardingGroup: "B",
      },
    }),
    expectedDigest: "1044dfdba8b40e04be9ca1500c6b8b90d62f23fb08f92e2fbf1ad44a05ec9644a8f31a30da6b512d3d0cc422a546551feb0661f2d8968605d98433fc27620568",
  },
  {
    name: "reservation-complete",
    document: withOverrides({
      profile: { id: "reservation", version: 1 },
      profileData: {
        resourceId: "room-204",
        startsAt: "2027-04-01T09:00:00.000Z",
        endsAt: "2027-04-01T17:00:00.000Z",
        locationRef: "building-a",
        capacityRef: "capacity-1",
      },
    }),
    expectedDigest: "68a57722f4035b9004eaed4bb03c680f4170e847a0d9507162e1cbce207141ac6dc043421f9e594586236b6b3cbee1b6616dbbc364f138d90347d956997cea42",
  },
  {
    name: "claim-complete",
    document: withOverrides({
      profile: { id: "claim", version: 1 },
      profileData: {
        itemRef: "parcel-123",
        collectionLocation: "pickup-desk",
        claimWindow: {
          startsAt: "2027-04-01T09:00:00.000Z",
          endsAt: "2027-04-01T17:00:00.000Z",
        },
      },
    }),
    expectedDigest: "4736bb8806d46fcbdd374de52d813e5da19ce19c41494b120a88a620cfc002451a9fa806de42f4f9ed4bc4390c64196ed8c8b3ea562a0a43b71f9ff852c4bffa",
  },
  {
    name: "access-pass-complete",
    document: withOverrides({
      profile: { id: "access-pass", version: 1 },
      profileData: {
        facilityId: "campus-1",
        zoneIds: ["north", "south"],
        accessWindow: {
          startsAt: "2027-04-01T09:00:00.000Z",
          endsAt: "2027-04-01T17:00:00.000Z",
        },
      },
    }),
    expectedDigest: "e49af8eb64dc57dfcf25d9a3b13b53617da3471a28a7200b53a9890e24e24debe7b5e22c40d3d1a8898bf3ec8cec288a663768e933cc4e88f3833b4656bc0c7b",
  },
  {
    name: "usage-limited",
    document: withOverrides({ usage: { mode: "limited", maxRedemptions: 3 } }),
    expectedDigest: "36648ee0cb9ba292045cad59c7333de6ce7f8d9d4975b77ae44785dec0e81b27e69ba5e78fc7b7cb825ade964d8b16fdf47e374df3542898178eaf654e22e827",
  },
  {
    name: "usage-unlimited",
    document: withOverrides({ usage: { mode: "unlimited" } }),
    expectedDigest: "0a51bcb5df5cf4a67f6bf8fc6d7ca8a4c817c478d4d60f2227c1edf8292acaaaef79fd8bc24f9fca1f95d2466b47c72aae3591fdd1f6bcb8576e8fbc899d5cc4",
  },
  {
    name: "holder-bound-optional",
    document: withOverrides({
      holderPolicy: {
        mode: "bound",
        acceptance: "optional",
        holderRef: "holder-1",
        publicKeyFingerprint: goldenHolderFingerprint,
      },
    }),
    expectedDigest: "ecae93acf0c5ad63f2ad8dca6759e3e51e9008f9cf014d4837957aac9dbec585648c5ee445f2cbc804b4fd7c60cb1078edc12c06b7221d36540631bf887db339",
  },
  {
    name: "holder-bound-required",
    document: withOverrides({
      holderPolicy: {
        mode: "bound",
        acceptance: "required",
        holderRef: "holder-1",
        publicKeyFingerprint: goldenHolderFingerprint,
      },
    }),
    expectedDigest: "933874d9d2254e165bfa9e2dc72e57ddd9f3cb3e75292ff9ed695cc40c171d500fe79010df2995f2f4790b4532bfc57c62b134e5a010cd1936252146d08d19b8",
  },
  {
    name: "staff-explicit",
    document: withOverrides({
      signingPolicy: {
        ...data().signingPolicy,
        staff: {
          mode: "explicit",
          requiredSignerIds: [parseSignerId("security-b"), parseSignerId("security-a")],
        },
      },
    }),
    expectedDigest: "7cc0b3a52157aa4743f2ebaaaa0dec5604722f76be31326e6ccf421a240572c569a78b3416158b10d72841525b5d6d27148e89bf9958f0a0626cf684b08e5e77",
  },
  {
    name: "staff-all-of",
    document: withOverrides({
      signingPolicy: {
        ...data().signingPolicy,
        staff: { mode: "all-of", groupId: "gate-staff", rosterVersion: "roster-v1" },
      },
    }),
    expectedDigest: "7f4ff69c3562f367f0e2a2cd137c6bb737c542874ce852bbb3b3f9544e1819b3c7bc4f762329483f13f4b0928593e58551097d81817c504eed645433d78a54f7",
  },
  {
    name: "staff-threshold",
    document: withOverrides({
      signingPolicy: {
        ...data().signingPolicy,
        staff: {
          mode: "threshold",
          groupId: "gate-staff",
          rosterVersion: "roster-v1",
          requiredCount: 2,
        },
      },
    }),
    expectedDigest: "ed5c9b4b7a40afd8a4e023b97e9394f8346a40a1178271281b9536d92df86a623d7d1d9b14c865033f3c3c85cd6fbd26cfd8b42d5f0922d0f1447c5ec57bcf47",
  },
  {
    name: "algorithm-input-order-normalized",
    document: withOverrides({
      signingPolicy: {
        ...data().signingPolicy,
        requiredAlgorithms: ["pq:ml-dsa-87", "classic:ed25519"],
      },
    }),
    expectedDigest: "b8b6d2b8d47e3491eabd9ac492becd59a16568bf64aca8245fc53d769b8b036ca3649256e6856085914efd91a60587e1328be62e74fcd449a458b7c7ac4df707",
  },
  {
    name: "extensions-sorted-nested-json",
    document: withOverrides({
      extensions: [
        {
          namespace: "zeta",
          name: "last",
          critical: false,
          value: { enabled: true, level: 2 },
        },
        {
          namespace: "alpha",
          name: "first",
          critical: false,
          value: [1, "two", null],
        },
      ],
    }),
    expectedDigest: "21ef7b3c6f93d510847b3aba6b201d10585a942bf00d0e21336224d4fe6a5d9d375c10c627fa162db97d4ccd611679300c11b5b6f224edc29c2ed1fa3e0e4d00",
  },
  {
    name: "transferable-with-explicit-validity",
    document: withOverrides({
      validity: {
        issuedAt: "2027-04-01T08:00:00.000Z",
        notBefore: "2027-04-01T07:00:00.000Z",
        expiresAt: "2027-04-01T18:00:00.000Z",
      },
      transferPolicy: {
        mode: "transferable",
        requiresHolderAcceptance: true,
        maxTransfers: 2,
      },
    }),
    expectedDigest: "5a47d5bcd6c1f67b99406de775f61d19d8e45952f0c41a6e89563ad454f96b6cc7d087203b6e126ef25d7c7400a493d2d920955a2d366a901edc1f6428c65dcf",
  },
  {
    name: "authority-context-and-supersedes",
    document: withOverrides({
      authorityContext: {
        authorityId: parseAuthorityId("authority-1"),
        profile: { id: "event-entry", version: 1 },
        revision: 3,
        digest: MajikHash.digest("context", HASH_ALGORITHM_ID.SHA3_512),
      },
      supersedes: {
        ticketId: parseTicketId("123e4567-e89b-42d3-a456-426614174002"),
        documentDigest: MajikHash.digest("previous-ticket-document", HASH_ALGORITHM_ID.SHA3_512),
        reason: "replacement",
      },
    }),
    expectedDigest: "84777d0e789750cb639a22c8dacb2e195878fbe3f8fb7b0c5a70415152e374525386a29981bdb9b47e7ebde4e162179aa9df15c52c6fa92fcb03d8c58f414af0",
  },
];

describe("MJKTIX V1 golden payload matrix", () => {
  it.each(goldenPayloadVectors)(
    "matches the $name canonical SHA3-512 payload digest",
    ({ document, expectedDigest }) => {
      expect(buildCanonicalTicketPayloadDigest(document).toJSON().hash).toBe(expectedDigest);
    },
  );

  it("keeps display metadata outside the canonical payload digest", () => {
    const original = data();
    const relabeled = {
      ...original,
      metadata: { label: "Different display label", counter: 99 },
    };
    expect(buildCanonicalTicketPayloadDigest(relabeled).equals(
      buildCanonicalTicketPayloadDigest(original),
    )).toBe(true);
  });
});
