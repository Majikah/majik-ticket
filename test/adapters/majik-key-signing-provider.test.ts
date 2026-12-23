import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { KeyId, MajikKey } from "@majikah/majik-key";
import type { KeyId as MajikKeyId } from "@majikah/majik-key";
import {
  HASH_ALGORITHM_ID,
  MajikSignature,
  MajikSignatureRecordV2,
} from "@majikah/majik-signature";
import {
  MAJIK_TICKET_ERROR,
  MajikTicketValidationError,
  ProviderUnavailableError,
} from "../../src/core/errors/errors.js";
import {
  MajikKeySigningProvider,
  majikTicketSignatureContentType,
  type MajikKeySignerBinding,
} from "../../src/adapters/majik-key-signing-provider.js";
import type { OpaqueSignatureArtifact } from "../../src/core/domain/proofs.js";
import type { TicketSignatureRequest } from "../../src/core/domain/types.js";
import {
  parseAuthorityId,
  parseAuthorityKeyId,
  parseSignerId,
} from "../../src/core/identity/ids.js";

const PASSPHRASE = "TestPassphrase123!";
const AUTHORITY_ID = parseAuthorityId("event-authority");
const AUTHORITY_SIGNER_ID = parseSignerId("event-authority-signer");
const AUTHORITY_KEY_ID = parseAuthorityKeyId("event-authority-key");
const ISSUER_SIGNER_ID = parseSignerId("box-office");
const ISSUER_KEY_ID = parseAuthorityKeyId("box-office-key");
const HYBRID_ALGORITHMS = [KeyId.ED25519, KeyId.ML_DSA_87] as const;

let authorityKey: MajikKey | undefined;
let issuerKey: MajikKey | undefined;

beforeAll(async () => {
  const authorityMnemonic = await MajikKey.generateMnemonic(128, "en");
  const issuerMnemonic = await MajikKey.generateMnemonic(128, "en");
  authorityKey = await MajikKey.create(authorityMnemonic, PASSPHRASE, "Test authority");
  issuerKey = await MajikKey.create(issuerMnemonic, PASSPHRASE, "Test issuer");
});

afterAll(() => {
  authorityKey?.lock();
  issuerKey?.lock();
});

function createProvider(
  issuerAlgorithms?: readonly MajikKeyId[],
): MajikKeySigningProvider {
  const signers: MajikKeySignerBinding[] = [
    {
      signerId: AUTHORITY_SIGNER_ID,
      keyId: AUTHORITY_KEY_ID,
      role: "authority",
      key: authorityKey!,
      algorithms: [KeyId.ED25519, KeyId.ML_DSA_87],
    },
    {
      signerId: ISSUER_SIGNER_ID,
      keyId: ISSUER_KEY_ID,
      role: "issuer",
      key: issuerKey!,
      ...(issuerAlgorithms !== undefined ? { algorithms: issuerAlgorithms } : {}),
    },
  ];

  return new MajikKeySigningProvider({
    signers,
    authorities: [{ authorityId: AUTHORITY_ID, signerId: AUTHORITY_SIGNER_ID }],
  });
}

function signatureRequest(
  overrides: Partial<TicketSignatureRequest> = {},
): TicketSignatureRequest {
  return {
    signerId: ISSUER_SIGNER_ID,
    keyId: ISSUER_KEY_ID,
    purpose: "ticket-issuer",
    payload: new TextEncoder().encode("MajikTicket provider integration test payload"),
    requiredAlgorithms: HYBRID_ALGORITHMS,
    ...overrides,
  };
}

function expectedSigner(key: MajikKey, algorithms: readonly MajikKeyId[]) {
  return {
    signerId: key.fingerprint,
    keys: algorithms.map((id) => ({
      id,
      publicKey: Buffer.from(key.getPublicKey(id)).toString("base64"),
    })),
  };
}

describe("MajikKeySigningProvider", () => {
  it("resolves signer and authority identities using public material only", async () => {
    const provider = createProvider();
    const signer = await provider.resolveSigner(ISSUER_SIGNER_ID);
    const authority = await provider.resolveAuthority(AUTHORITY_ID);

    expect(signer).toMatchObject({
      signerId: ISSUER_SIGNER_ID,
      role: "issuer",
      keyId: ISSUER_KEY_ID,
      publicKeyFingerprint: issuerKey!.fingerprint,
      algorithmCapabilities: [KeyId.ED25519, KeyId.ML_DSA_87],
    });
    expect(authority).toMatchObject({
      authorityId: AUTHORITY_ID,
      keyId: AUTHORITY_KEY_ID,
      publicKeyFingerprint: authorityKey!.fingerprint,
      algorithmCapabilities: [KeyId.ED25519, KeyId.ML_DSA_87],
    });
    expect(authority?.publicKey).toEqual(authorityKey!.getPublicKey(KeyId.X25519));
    expect(signer?.verificationKeys.map((entry) => entry.id)).toEqual([
      KeyId.ED25519,
      KeyId.ML_DSA_87,
    ]);
    expect(signer?.verificationKeys[0]?.publicKey).toBe(
      Buffer.from(issuerKey!.getPublicKey(KeyId.ED25519)).toString("base64"),
    );
    expect(signer?.principalId).toBeUndefined();
    expect(Object.keys(signer ?? {})).not.toContain("privateKey");
    expect(Object.keys(authority ?? {})).not.toContain("privateKey");
    expect(await provider.resolveSigner(parseSignerId("unknown-signer"))).toBeUndefined();
    expect(await provider.resolveAuthority(parseAuthorityId("unknown-authority"))).toBeUndefined();
  });

  it("signs a ticket-purpose payload with the exact requested hybrid algorithms", async () => {
    const provider = createProvider();
    const request = signatureRequest();
    const response = await provider.sign(request);

    expect(response).toMatchObject({
      signerId: ISSUER_SIGNER_ID,
      keyId: ISSUER_KEY_ID,
      purpose: "ticket-issuer",
      algorithms: [...HYBRID_ALGORITHMS],
    });
    expect(response.signedAt).toBeTruthy();

    const artifact = response.evidence as OpaqueSignatureArtifact;
    expect(artifact).toMatchObject({
      provider: "@majikah/majik-signature",
      version: 2,
    });
    const record = MajikSignatureRecordV2.fromJSON(artifact.value);
    expect(record.algorithms).toEqual([...HYBRID_ALGORITHMS]);
    expect(record.contentType).toBe(majikTicketSignatureContentType("ticket-issuer"));
    expect(record.contentHash.alg).toBe(HASH_ALGORITHM_ID.SHA3_512);

    const verification = await MajikSignature.v2.verify(
      request.payload,
      record,
      expectedSigner(issuerKey!, HYBRID_ALGORITHMS),
      { requiredAlgorithms: HYBRID_ALGORITHMS },
    );
    expect(verification.valid).toBe(true);
  });

  it("routes authority-purpose statements through the authority provider boundary", async () => {
    const provider = createProvider();
    const request = signatureRequest({
      signerId: AUTHORITY_SIGNER_ID,
      keyId: AUTHORITY_KEY_ID,
      purpose: "ticket-authority",
      requiredAlgorithms: [KeyId.ED25519],
    });
    const response = await provider.signAuthority(request);
    const artifact = response.evidence as OpaqueSignatureArtifact;
    const record = MajikSignatureRecordV2.fromJSON(artifact.value);

    expect(response.purpose).toBe("ticket-authority");
    expect(record.contentType).toBe(majikTicketSignatureContentType("ticket-authority"));

    const verification = await MajikSignature.v2.verify(
      request.payload,
      record,
      expectedSigner(authorityKey!, [KeyId.ED25519]),
      { requiredAlgorithms: [KeyId.ED25519] },
    );
    expect(verification.valid).toBe(true);
  });

  it("rejects role substitution, key-id substitution, and authority signing through the signer port", async () => {
    const provider = createProvider();

    await expect(provider.sign(signatureRequest({
      purpose: "ticket-authority",
    }))).rejects.toMatchObject({
      code: MAJIK_TICKET_ERROR.UNAUTHORIZED_ISSUER,
    });

    await expect(provider.signAuthority(signatureRequest({
      purpose: "ticket-issuer",
    }))).rejects.toMatchObject({
      code: MAJIK_TICKET_ERROR.UNAUTHORIZED_ISSUER,
    });

    await expect(provider.sign(signatureRequest({
      keyId: parseAuthorityKeyId("unrelated-key"),
    }))).rejects.toMatchObject({
      code: MAJIK_TICKET_ERROR.UNAUTHORIZED_ISSUER,
    });
  });

  it("rejects algorithm downgrade outside the configured signer capability set", async () => {
    const provider = createProvider([KeyId.ED25519]);

    await expect(provider.sign(signatureRequest())).rejects.toMatchObject({
      code: MAJIK_TICKET_ERROR.ALGORITHM_POLICY_MISMATCH,
    });
  });

  it("rejects locked accounts without attempting to export private-key material", async () => {
    const provider = createProvider();
    issuerKey!.lock();

    try {
      await expect(provider.sign(signatureRequest())).rejects.toBeInstanceOf(
        ProviderUnavailableError,
      );
    } finally {
      await issuerKey!.unlock(PASSPHRASE);
    }
  });

  it("rejects an authority-role signer without an authority mapping", () => {
    expect(() => new MajikKeySigningProvider({
      signers: [{
        signerId: AUTHORITY_SIGNER_ID,
        keyId: AUTHORITY_KEY_ID,
        role: "authority",
        key: authorityKey!,
      }],
    })).toThrow(MajikTicketValidationError);
  });


  it("rejects one MajikKey fingerprint aliased to multiple signer IDs", () => {
    expect(() => new MajikKeySigningProvider({
      signers: [
        {
          signerId: ISSUER_SIGNER_ID,
          keyId: ISSUER_KEY_ID,
          role: "issuer",
          key: issuerKey!,
        },
        {
          signerId: parseSignerId("second-issuer-id"),
          keyId: parseAuthorityKeyId("second-issuer-key"),
          role: "staff",
          key: issuerKey!,
        },
      ],
    })).toThrow(MajikTicketValidationError);
  });

  it("rejects mapping one authority signer to multiple authority IDs", () => {
    expect(() => new MajikKeySigningProvider({
      signers: [{
        signerId: AUTHORITY_SIGNER_ID,
        keyId: AUTHORITY_KEY_ID,
        role: "authority",
        key: authorityKey!,
      }],
      authorities: [
        { authorityId: AUTHORITY_ID, signerId: AUTHORITY_SIGNER_ID },
        { authorityId: parseAuthorityId("second-authority"), signerId: AUTHORITY_SIGNER_ID },
      ],
    })).toThrow(MajikTicketValidationError);
  });

  it("rejects KEM algorithms as signature capabilities", () => {
    expect(() => new MajikKeySigningProvider({
      signers: [{
        signerId: ISSUER_SIGNER_ID,
        keyId: ISSUER_KEY_ID,
        role: "issuer",
        key: issuerKey!,
        algorithms: [KeyId.ML_KEM_768],
      }],
    })).toThrow(MajikTicketValidationError);
  });
});
