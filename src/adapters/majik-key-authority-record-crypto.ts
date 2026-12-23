import { MajikKey } from "@majikah/majik-key";
import type { KeyId } from "@majikah/majik-key";
import {
  HASH_ALGORITHM_ID,
  MajikSignature,
  MajikSignatureRecordV2,
  resolveSignatureAlgorithms,
} from "@majikah/majik-signature";
import type { ExpectedSignerV2 } from "@majikah/majik-signature";
import type { TicketSignerIdentity } from "../domain/types.js";
import type { AuthorityRecordSignatureRequest } from "../domain/authority-records.js";
import type { AuthorityRecordSigner, AuthorityRecordSignatureVerifier } from "../ports/authority-record-crypto.js";
import { ProviderUnavailableError, MajikTicketValidationError, MAJIK_TICKET_ERROR } from "../errors/errors.js";
import { bytesToBase64 } from "@majikah/majik-signature";

/** Majik Signature V2 content type for one authority-control record purpose. */
export function authorityRecordContentType(purpose: AuthorityRecordSignatureRequest["purpose"]): string {
  return "application/vnd.majikah.mjktix; purpose=" + purpose;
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
    if (capabilities.length === 0 || capabilities.some((algorithm) => !supported.has(algorithm))) {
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

  async sign(request: Omit<AuthorityRecordSignatureRequest, "signer">) {
    this.#assertRequest(request, this.identity);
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

  async verify(request: AuthorityRecordSignatureRequest, signature: import("../domain/proofs.js").OpaqueSignatureArtifact): Promise<boolean> {
    try {
      this.#assertRequest(request, request.signer);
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

  #assertRequest(request: Omit<AuthorityRecordSignatureRequest, "signer"> | AuthorityRecordSignatureRequest, identity: TicketSignerIdentity): void {
    if (!request || !(request.payload instanceof Uint8Array) || request.payload.byteLength === 0 ||
        request.payload.byteLength > 1_048_576) {
      throw new MajikTicketValidationError("Authority record payload must be non-empty bounded bytes.", "payload");
    }
    if (!identity || identity.role !== "authority" ||
        (identity.signerId !== this.identity.signerId ||
         identity.keyId !== this.identity.keyId ||
         identity.publicKeyFingerprint !== this.identity.publicKeyFingerprint)) {
      if (identity !== this.identity) throw new MajikTicketValidationError(
        "Authority record signature does not match the configured authority identity.",
        "signer",
        MAJIK_TICKET_ERROR.UNTRUSTED_AUTHORITY,
      );
    }
    if (!Array.isArray(request.requiredAlgorithms) || request.requiredAlgorithms.length === 0 ||
        request.requiredAlgorithms.length > 8 || new Set(request.requiredAlgorithms).size !== request.requiredAlgorithms.length) {
      throw new MajikTicketValidationError("Authority record algorithm set is invalid.", "requiredAlgorithms");
    }
    if (request.purpose !== "authority-manifest-v1" &&
        request.purpose !== "authority-key-transition-v1" &&
        request.purpose !== "ticket-status-update-v1" &&
        request.purpose !== "authority-context-update-v1") {
      throw new MajikTicketValidationError("Unsupported authority record signature purpose.", "purpose");
    }
    if (!(request.timestamp && typeof request.timestamp === "string")) throw new MajikTicketValidationError("Authority record timestamp is required.", "timestamp");
    if (request.validUntil !== undefined && typeof request.validUntil !== "string") throw new MajikTicketValidationError("Authority record validUntil is invalid.", "validUntil");
  }
}
