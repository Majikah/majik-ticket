import { KeyId as MAJIK_KEY_IDS, MajikKey } from "@majikah/majik-key";
import type { KeyId } from "@majikah/majik-key";
import {
  HASH_ALGORITHM_ID,
  MajikSignature,
  MajikSignatureRecordV2,
  resolveSignatureAlgorithms,
} from "@majikah/majik-signature";
import type { ExpectedSignerV2 } from "@majikah/majik-signature";
import type { TicketAuthorityIdentity, TicketSignerIdentity } from "../core/domain/types.js";
import { authorityRecordContentType, type AuthorityRecordSignatureRequest } from "../core/domain/authority-records.js";
import type { AuthorityRecordSigner, AuthorityRecordSignatureVerifier } from "../core/ports/authority-record-crypto.js";
import { ProviderUnavailableError, MajikTicketValidationError, MAJIK_TICKET_ERROR } from "../core/errors/errors.js";
import { bytesToBase64 } from "@majikah/majik-signature";
import { assertCanonicalUtcTimestamp } from "../core/validation/common.js";
import { parseAuthorityId } from "../core/identity/ids.js";
import type { AuthorityId } from "../core/identity/ids.js";

/**
 * Create the public X25519 authority identity descriptor for a MajikKey handle.
 * Only public bytes are returned; the handle retains control of private keys.
 */
/** Build a public authority identity from a matching authority-role signer and Majik Key. */
export function createTicketAuthorityIdentity(
  authorityId: AuthorityId,
  key: MajikKey,
  signer: TicketSignerIdentity,
): TicketAuthorityIdentity {
  const parsedAuthorityId = parseAuthorityId(authorityId);
  if (!(key instanceof MajikKey) || signer.role !== "authority" ||
      signer.publicKeyFingerprint !== key.fingerprint) {
    throw new MajikTicketValidationError(
      "Authority identity must match an authority-role signer and its MajikKey handle.",
      "authority",
      MAJIK_TICKET_ERROR.UNTRUSTED_AUTHORITY,
    );
  }
  const publicKey = Uint8Array.from(key.getPublicKey(MAJIK_KEY_IDS.X25519));
  if (publicKey.byteLength !== 32) {
    throw new MajikTicketValidationError(
      "MajikKey authority identity must expose a 32-byte X25519 public key.",
      "authority.publicKey",
      MAJIK_TICKET_ERROR.INVALID_IDENTIFIER,
    );
  }
  return Object.freeze({
    authorityId: parsedAuthorityId,
    keyId: signer.keyId,
    publicKeyFingerprint: key.fingerprint,
    publicKey,
    algorithmCapabilities: Object.freeze([...signer.algorithmCapabilities]),
  });
}

/**
 * Majik Key-backed signer and verifier for authority manifests, key transitions,
 * ticket-status snapshots, and authority-context updates.
 *
 * The signing key is supplied as a handle. This adapter never exports private
 * key bytes; verification uses only the public descriptors in the authenticated
 * trust chain passed by AuthorityTrustService.
 */
export class MajikKeyAuthorityRecordCrypto implements AuthorityRecordSigner, AuthorityRecordSignatureVerifier {
  readonly identity: TicketSignerIdentity;
  readonly #key: MajikKey;

  /** Configure authority-record signing and verification for one matching authority key. */
  constructor(options: { readonly key: MajikKey; readonly identity: TicketSignerIdentity }) {
    if (!(options.key instanceof MajikKey)) throw new TypeError("A MajikKey handle is required.");
    if (options.identity.role !== "authority" || options.identity.publicKeyFingerprint !== options.key.fingerprint) {
      throw new MajikTicketValidationError(
        "Authority record signer identity must match the configured authority MajikKey.",
        "identity",
        MAJIK_TICKET_ERROR.UNTRUSTED_AUTHORITY,
      );
    }
    const supported = new Set(options.key.listKeys().filter((entry) => entry.purpose === "signature").map((entry) => entry.id));
    const capabilities = [...options.identity.algorithmCapabilities];
    const verificationKeys = new Map(options.identity.verificationKeys.map((entry) => [entry.id, entry.publicKey]));
    if (capabilities.length === 0 || capabilities.some((algorithm) =>
      !supported.has(algorithm) || verificationKeys.get(algorithm) !== bytesToBase64(options.key.getPublicKey(algorithm))
    )) {
      throw new MajikTicketValidationError(
        "Authority record signer algorithms must be present in the configured MajikKey handle.",
        "identity.algorithmCapabilities",
        MAJIK_TICKET_ERROR.ALGORITHM_POLICY_MISMATCH,
      );
    }
    this.#key = options.key;
    this.identity = Object.freeze({
      ...options.identity,
      algorithmCapabilities: Object.freeze([...capabilities].sort()),
      verificationKeys: Object.freeze(options.identity.verificationKeys.map((entry) => Object.freeze({ ...entry }))),
    });
  }

  /** Sign an authority-control record using the exact configured algorithm set. */
  async sign(request: Omit<AuthorityRecordSignatureRequest, "signer">) {
    this.#assertRequest(request, this.identity, true);
    if (this.#key.isLocked) throw new ProviderUnavailableError("MajikKey authority record signer is locked");
    const configured = [...this.identity.algorithmCapabilities].sort();
    const selected = [...request.requiredAlgorithms].sort();
    if (configured.length !== selected.length || configured.some((algorithm, index) => algorithm !== selected[index])) {
      throw new MajikTicketValidationError(
        "Authority record signing must use the exact configured hybrid algorithm set.",
        "requiredAlgorithms",
        MAJIK_TICKET_ERROR.ALGORITHM_POLICY_MISMATCH,
      );
    }
    let algorithms: readonly KeyId[];
    try {
      algorithms = resolveSignatureAlgorithms([...request.requiredAlgorithms]).map((handler) => handler.keyId);
    } catch (cause) {
      throw new MajikTicketValidationError(
        "Majik Signature cannot resolve the authority record algorithm set.",
        "requiredAlgorithms",
        MAJIK_TICKET_ERROR.UNSUPPORTED_ALGORITHM,
        cause,
      );
    }
    const record = await MajikSignature.v2.sign(
      Uint8Array.from(request.payload),
      this.#key,
      {
        algorithms: [...algorithms],
        hashAlgorithm: HASH_ALGORITHM_ID.SHA3_512,
        contentType: authorityRecordContentType(request.purpose),
        timestamp: request.timestamp,
        ...(request.validUntil !== undefined ? { validUntil: request.validUntil } : {}),
      },
    );
    return Object.freeze({
      provider: "@majikah/majik-signature" as const,
      version: 2,
      value: Uint8Array.from(record.toCBOR()),
    });
  }

  /** Verify an authority-control record against its declared signer and purpose. */
  async verify(request: AuthorityRecordSignatureRequest, signature: import("../core/domain/proofs.js").OpaqueSignatureArtifact): Promise<boolean> {
    try {
      this.#assertRequest(request, request.signer, false);
      if (signature.provider !== "@majikah/majik-signature" || signature.version !== 2 ||
          !(signature.value instanceof Uint8Array)) return false;
      const record = MajikSignatureRecordV2.fromCBOR(Uint8Array.from(signature.value));
      const expectedAlgorithms = [...request.requiredAlgorithms].sort();
      if (
        record.signerId !== request.signer.publicKeyFingerprint ||
        record.contentType !== authorityRecordContentType(request.purpose) ||
        record.timestamp !== request.timestamp ||
        record.validUntil !== request.validUntil ||
        record.contentHash.alg !== HASH_ALGORITHM_ID.SHA3_512 ||
        record.algorithms.length !== expectedAlgorithms.length ||
        [...record.algorithms].sort().some((algorithm, index) => algorithm !== expectedAlgorithms[index])
      ) return false;
      const expected: ExpectedSignerV2 = {
        signerId: request.signer.publicKeyFingerprint as ExpectedSignerV2["signerId"],
        keys: request.requiredAlgorithms.map((algorithm) => {
          const key = request.signer.verificationKeys.find((entry) => entry.id === algorithm);
          if (!key) throw new Error("Authenticated authority descriptor omits a required public key.");
          // Majik Signature's ExpectedSignerV2 accepts canonical Base64 public key descriptors.
          return { id: algorithm, publicKey: key.publicKey };
        }),
      };
      const result = await MajikSignatureRecordV2.verify(
        Uint8Array.from(request.payload),
        record,
        expected,
        { requiredAlgorithms: [...request.requiredAlgorithms] as KeyId[], now: new Date(request.timestamp) },
      );
      return result.valid;
    } catch {
      return false;
    }
  }

  #assertRequest(
    request: Omit<AuthorityRecordSignatureRequest, "signer"> | AuthorityRecordSignatureRequest,
    identity: TicketSignerIdentity,
    requireConfiguredIdentity: boolean,
  ): void {
    if (!request || !(request.payload instanceof Uint8Array) || request.payload.byteLength === 0 || request.payload.byteLength > 1_048_576) {
      throw new MajikTicketValidationError("Authority record payload must be non-empty bounded bytes.", "payload");
    }
    if (!identity || identity.role !== "authority") {
      throw new MajikTicketValidationError("Authority record signer must have authority role.", "signer", MAJIK_TICKET_ERROR.UNTRUSTED_AUTHORITY);
    }
    if (requireConfiguredIdentity && (
      identity.signerId !== this.identity.signerId ||
      identity.keyId !== this.identity.keyId ||
      identity.publicKeyFingerprint !== this.identity.publicKeyFingerprint
    )) {
      throw new MajikTicketValidationError("Signing identity does not match the configured local MajikKey.", "signer", MAJIK_TICKET_ERROR.UNTRUSTED_AUTHORITY);
    }
    if (!Array.isArray(identity.algorithmCapabilities) || !Array.isArray(identity.verificationKeys) ||
        identity.algorithmCapabilities.length === 0 || identity.algorithmCapabilities.length > 8 ||
        identity.verificationKeys.length !== identity.algorithmCapabilities.length ||
        new Set(identity.algorithmCapabilities).size !== identity.algorithmCapabilities.length) {
      throw new MajikTicketValidationError("Authority signer descriptor has an incomplete algorithm/public-key set.", "signer.verificationKeys", MAJIK_TICKET_ERROR.ALGORITHM_POLICY_MISMATCH);
    }
    if (!Array.isArray(request.requiredAlgorithms) || request.requiredAlgorithms.length === 0 || request.requiredAlgorithms.length > 8 ||
        new Set(request.requiredAlgorithms).size !== request.requiredAlgorithms.length ||
        request.requiredAlgorithms.length !== identity.algorithmCapabilities.length ||
        request.requiredAlgorithms.some((algorithm) => !identity.algorithmCapabilities.includes(algorithm))) {
      throw new MajikTicketValidationError("Authority record must use the exact complete signer algorithm set.", "requiredAlgorithms", MAJIK_TICKET_ERROR.ALGORITHM_POLICY_MISMATCH);
    }
    const keyIds = new Set(identity.verificationKeys.map((entry) => entry.id));
    if (keyIds.size !== identity.algorithmCapabilities.length ||
        identity.algorithmCapabilities.some((algorithm) => !keyIds.has(algorithm)) ||
        identity.verificationKeys.some((entry) => typeof entry.publicKey !== "string" || entry.publicKey.length === 0)) {
      throw new MajikTicketValidationError("Authority verification keys do not match its advertised algorithms.", "signer.verificationKeys", MAJIK_TICKET_ERROR.ALGORITHM_POLICY_MISMATCH);
    }
    if (request.purpose !== "authority-manifest-v1" &&
        request.purpose !== "authority-key-transition-v1" &&
        request.purpose !== "ticket-status-update-v1" &&
        request.purpose !== "authority-context-update-v1") {
      throw new MajikTicketValidationError("Unsupported authority record signature purpose.", "purpose");
    }
    assertCanonicalUtcTimestamp(request.timestamp, "timestamp");
    if (request.validUntil !== undefined) {
      assertCanonicalUtcTimestamp(request.validUntil, "validUntil");
      if (Date.parse(request.validUntil) <= Date.parse(request.timestamp)) {
        throw new MajikTicketValidationError("Authority record validUntil must be later than its signature timestamp.", "validUntil");
      }
    }
  }
}
