import { describe, expect, it } from "vitest";
import {
  HASH_ALGORITHM_ID,
  MajikHash,
  MajikSignatureEnvelopeV2,
  MajikSignatureRecordV2,
} from "@majikah/majik-signature";
import {
  parseAuthorityId,
  parseAuthorityKeyId,
  parseIssuerId,
  parseSignerId,
  parseTicketId,
  parseEventId,
  parseMajikKeyFingerprint,
} from "../../src/core/identity/ids.js";
import {
  EventTicket,
  FinalizedTicket,
  MajikTicketDocument,
} from "../../src/core/domain/ticket-document.js";
import { majikTicketSignatureContentType } from "../../src/core/domain/signature-content-type.js";
import type {
  TicketDocumentData,
  TicketMetadata,
  FinalizedTicketData,
  EventMetadata,
} from "../../src/core/domain/types.js";
import {
  buildCanonicalTicketDocumentDigest,
  buildCanonicalTicketPayloadBytes,
  buildCanonicalTicketPayloadDigest,
  serializeMajikTicketV1,
} from "../../src/core/protocol/v1/wire.js";

const ALGORITHM = "classic:ed25519" as const;
const encoded = (bytes: Uint8Array): string =>
  btoa(String.fromCharCode(...bytes));

const authorityFingerprint = parseMajikKeyFingerprint(
  encoded(new Uint8Array(32).fill(1)),
);
const issuerFingerprint = parseMajikKeyFingerprint(
  encoded(new Uint8Array(32).fill(2)),
);

const baseData = <
  TMetadata extends TicketMetadata = TicketMetadata,
>(): TicketDocumentData<"event-entry", TMetadata> => ({
  format: "MJKTIX",
  protocolVersion: 1,
  ticketId: parseTicketId("123e4567-e89b-42d3-a456-426614174000"),
  authorityId: parseAuthorityId("authority-1"),
  issuerId: parseIssuerId("issuer-1"),
  profile: { id: "event-entry", version: 1 },
  profileData: {
    eventId: parseEventId("123e4567-e89b-42d3-a456-426614174001"),
    scheduleRevisionAtIssue: 1,
  },
  validity: {
    issuedAt: "2027-04-01T08:00:00.000Z",
    expiresAt: "2027-04-01T18:00:00.000Z",
  },
  usage: { mode: "single" },
  transferPolicy: { mode: "non-transferable" },
  signingPolicy: {
    authoritySignerId: parseSignerId("owner"),
    issuerSignerId: parseSignerId("issuer"),
    authorityKeyId: parseAuthorityKeyId("owner-key"),
    issuerKeyId: parseAuthorityKeyId("issuer-key"),
    roster: {
      version: "v1",
      digest: MajikHash.digest("roster", HASH_ALGORITHM_ID.SHA3_512),
    },
    requiredAlgorithms: [ALGORITHM],
    staff: { mode: "none" },
  },
  holderPolicy: { mode: "bearer", acceptance: "none" },
  extensions: [],
});

const EXPIRES_AT = "2027-04-01T18:00:00.000Z";
const SIGNED_AT = "2027-04-01T08:00:00.000Z";
const SEALED_AT = "2027-04-01T08:01:00.000Z";

function makeSignatureRecord(
  fingerprint: string,
  fill: number,
  purpose: "ticket-authority" | "ticket-issuer" | "finalization-attestation",
  policyHash?: MajikHash,
): MajikSignatureRecordV2 {
  return MajikSignatureRecordV2.fromJSON({
    version: 2,
    payloadVersion: 2,
    signerId: fingerprint,
    keys: [{
      id: ALGORITHM,
      publicKey: encoded(new Uint8Array(32).fill(fill)),
    }],
    contentHash: MajikHash.digest("structural-fixture", HASH_ALGORITHM_ID.SHA3_512).toJSON(),
    contentType: majikTicketSignatureContentType(purpose),
    timestamp: SIGNED_AT,
    validUntil: EXPIRES_AT,
    ...(policyHash ? { policyHash: policyHash.toJSON() } : {}),
    signatures: [{
      alg: ALGORITHM,
      signature: encoded(new Uint8Array(64).fill(fill)),
    }],
  });
}

/**
 * Build a structurally consistent (not cryptographically authenticated) proof
 * bundle for document digest tests. Signature authenticity is outside this
 * value-model test and remains the verifier's responsibility.
 */
type TestMetadata = EventMetadata<{ readonly label?: string }>;

function finalizedData(
  metadata?: TestMetadata,
): FinalizedTicketData<"event-entry", TestMetadata> {
  const authorityRecord = makeSignatureRecord(
    authorityFingerprint,
    1,
    "ticket-authority",
  );
  let envelope = MajikSignatureEnvelopeV2.empty().withPolicy(
    {
      signers: {
        mode: "allowlist",
        allowedSigners: [
          {
            signerId: authorityFingerprint,
            keys: [{ id: ALGORITHM, publicKey: encoded(new Uint8Array(32).fill(1)) }],
          },
          {
            signerId: issuerFingerprint,
            keys: [{ id: ALGORITHM, publicKey: encoded(new Uint8Array(32).fill(2)) }],
          },
        ],
      },
      algorithms: { mode: "issuer" },
    },
    issuerFingerprint,
  );
  const issuerPolicyHash = envelope.createPolicyHash(
    [ALGORITHM],
    HASH_ALGORITHM_ID.SHA3_512,
  );
  const issuerRecord = makeSignatureRecord(
    issuerFingerprint,
    2,
    "ticket-issuer",
    issuerPolicyHash,
  );
  const finalizationAttestation = makeSignatureRecord(
    authorityFingerprint,
    3,
    "finalization-attestation",
  );
  envelope = envelope
    .withSignature(issuerRecord)
    .withSignature(authorityRecord)
    .withSeal(issuerFingerprint, SEALED_AT, HASH_ALGORITHM_ID.SHA3_512);

  return {
    ...baseData<TestMetadata>(),
    validity: { issuedAt: SIGNED_AT, expiresAt: EXPIRES_AT },
    proofs: {
      signatureEnvelope: {
        provider: "@majikah/majik-signature",
        version: 2,
        value: envelope,
      },
      envelopeSeal: {
        provider: "@majikah/majik-signature",
        version: 2,
        value: envelope.seal!,
      },
      signerProofs: [
        {
          signerId: parseSignerId("owner"),
          keyId: parseAuthorityKeyId("owner-key"),
          keyFingerprint: authorityFingerprint,
          role: "authority",
          purpose: "ticket-authority",
          algorithms: [ALGORITHM],
        },
        {
          signerId: parseSignerId("issuer"),
          keyId: parseAuthorityKeyId("issuer-key"),
          keyFingerprint: issuerFingerprint,
          role: "issuer",
          purpose: "ticket-issuer",
          algorithms: [ALGORITHM],
        },
      ],
      finalizationAttestation: {
        provider: "@majikah/majik-signature",
        version: 2,
        value: finalizationAttestation,
      },
      finalizationAttestationSigner: {
        signerId: parseSignerId("owner"),
        keyId: parseAuthorityKeyId("owner-key"),
        keyFingerprint: authorityFingerprint,
        algorithms: [ALGORITHM],
      },
    },
    ...(metadata !== undefined ? { metadata } : {}),
  };
}

describe("ticket document value classes", () => {
  it("creates an unverified immutable common document", () => {
    const doc = new MajikTicketDocument(baseData());
    expect(doc.trustState).toBe("unverified");
    expect(Object.isFrozen(doc.toData())).toBe(true);
    expect(Object.isFrozen(doc.profileData)).toBe(true);
  });

  it("projects a document into its EventTicket subclass", () => {
    const event = new EventTicket(baseData());
    expect(event.eventId).toBe(baseData().profileData.eventId);
    expect(event.scheduleRevisionAtIssue).toBe(1);
  });

  it("rejects a profile subclass with the wrong profile identifier", () => {
    expect(() => new EventTicket({
      ...baseData(),
      profile: { id: "queue", version: 1 },
    } as never)).toThrow();
  });

  it("requires a proof bundle for structurally finalized documents", () => {
    const artifact = { provider: "@majikah/majik-signature" as const, version: 2, value: {} };
    const finalData = {
      ...baseData(),
      proofs: {
        signatureEnvelope: artifact,
        envelopeSeal: artifact,
        signerProofs: [
          {
            signerId: parseSignerId("owner"),
            keyId: parseAuthorityKeyId("owner-key"),
            keyFingerprint: authorityFingerprint,
            role: "authority" as const,
            purpose: "ticket-authority" as const,
            algorithms: [ALGORITHM],
          },
          {
            signerId: parseSignerId("issuer"),
            keyId: parseAuthorityKeyId("issuer-key"),
            keyFingerprint: issuerFingerprint,
            role: "issuer" as const,
            purpose: "ticket-issuer" as const,
            algorithms: [ALGORITHM],
          },
        ],
        finalizationAttestation: artifact,
        finalizationAttestationSigner: {
          signerId: parseSignerId("owner"),
          keyId: parseAuthorityKeyId("owner-key"),
          keyFingerprint: authorityFingerprint,
          algorithms: [ALGORITHM],
        },
      },
    } as FinalizedTicketData<"event-entry">;
    expect(new FinalizedTicket(finalData).proofs.finalizationAttestation).toBe(artifact);
  });

  it("isolates metadata byte buffers at construction and on every read", () => {
    const suppliedBytes = Uint8Array.of(0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a);
    const suppliedTags = ["first"];
    const metadata: EventMetadata<{
      readonly label: string;
      readonly tags: readonly string[];
    }> = {
      name: "Conference",
      startsAt: "2027-04-01T09:00:00.000Z",
      label: "Original",
      tags: suppliedTags,
      image: { type: "binary", mediaType: "image/png", data: suppliedBytes },
    };
    const document = new EventTicket({
      ...baseData(),
      metadata,
    });

    suppliedBytes[0] = 0;
    suppliedTags.push("mutated");
    expect((document.metadata?.image as { data: Uint8Array }).data[0]).toBe(0x89);
    expect(document.metadata?.tags).toEqual(["first"]);

    const returnedMetadata = document.metadata!;
    (returnedMetadata.image as { data: Uint8Array }).data[0] = 0;
    expect((document.metadata?.image as { data: Uint8Array }).data[0]).toBe(0x89);

    const returnedData = document.toData();
    (returnedData.metadata!.image as { data: Uint8Array }).data[0] = 0;
    expect((document.metadata?.image as { data: Uint8Array }).data[0]).toBe(0x89);
    expect(Object.isFrozen(returnedMetadata)).toBe(true);
    expect(Object.isFrozen(returnedMetadata.image)).toBe(true);
  });

  it("replaces metadata by creating a new typed profile snapshot without mutating the original", () => {
    const original = new EventTicket({
      ...baseData(),
      metadata: {
        name: "Conference",
        startsAt: "2027-04-01T09:00:00.000Z",
        label: "Original",
      },
    });
    const updated = original.withMetadata({
      name: "Conference",
      startsAt: "2027-04-01T09:00:00.000Z",
      label: "Updated",
    });

    expect(updated).toBeInstanceOf(EventTicket);
    expect(updated).not.toBe(original);
    expect(updated.metadata?.label).toBe("Updated");
    expect(original.metadata?.label).toBe("Original");
    expect(updated.toData().profileData).toBe(original.toData().profileData);
  });

  it("preserves payload bytes, both digest scopes and proof artifacts when metadata is replaced", () => {
    const originalData = finalizedData({
      name: "Conference",
      startsAt: "2027-04-01T09:00:00.000Z",
      label: "Original",
    });
    const original = new EventTicket(originalData);
    const updated = original.withMetadata({
      name: "Conference",
      startsAt: "2027-04-01T09:00:00.000Z",
      label: "Updated",
    });

    expect(buildCanonicalTicketPayloadBytes(updated.toData())).toEqual(
      buildCanonicalTicketPayloadBytes(original.toData()),
    );
    expect(buildCanonicalTicketPayloadDigest(updated.toData()).equals(
      buildCanonicalTicketPayloadDigest(original.toData()),
    )).toBe(true);
    expect(buildCanonicalTicketDocumentDigest(updated.toData()).equals(
      buildCanonicalTicketDocumentDigest(original.toData()),
    )).toBe(true);

    const originalEnvelope = original.proofs!.signatureEnvelope.value as MajikSignatureEnvelopeV2;
    const updatedEnvelope = updated.proofs!.signatureEnvelope.value as MajikSignatureEnvelopeV2;
    const originalAttestation = original.proofs!.finalizationAttestation.value as MajikSignatureRecordV2;
    const updatedAttestation = updated.proofs!.finalizationAttestation.value as MajikSignatureRecordV2;
    expect(updated.proofs).toBe(original.proofs);
    expect(updatedEnvelope.toCBOR()).toEqual(originalEnvelope.toCBOR());
    expect(updatedAttestation.toCBOR()).toEqual(originalAttestation.toCBOR());

    const originalWire = serializeMajikTicketV1(original.toData());
    const updatedWire = serializeMajikTicketV1(updated.toData());
    expect(updatedWire).not.toEqual(originalWire);
  });

  it("can remove display metadata without changing the original document", () => {
    const original = new EventTicket({
      ...baseData(),
      metadata: {
        name: "Conference",
        startsAt: "2027-04-01T09:00:00.000Z",
      },
    });
    const withoutMetadata = original.withMetadata(undefined);
    expect(withoutMetadata.metadata).toBeUndefined();
    expect(original.metadata?.name).toBe("Conference");
  });
});
