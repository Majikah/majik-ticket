import {
  HASH_ALGORITHM_ID,
  MajikSignatureRecordV2,
} from "@majikah/majik-signature";
import type { ExpectedSignerV2 } from "@majikah/majik-signature";
import type { KeyId } from "@majikah/majik-key";
import type { AuthorityRecordSignatureRequest } from "../core/domain/authority-records.js";
import type { OpaqueSignatureArtifact } from "../core/domain/proofs.js";
import type { AuthorityRecordSignatureVerifier } from "../core/ports/authority-record-crypto.js";
import { authorityRecordContentType } from "../core/domain/authority-records.js";
import { assertCanonicalUtcTimestamp } from "../core/validation/common.js";

/**
 * Public-key-only verifier for authority-control records.
 *
 * Offline scanners use this adapter with signer descriptors authenticated by
 * AuthorityTrustService; no authority MajikKey handle or private key is needed.
 */
export class MajikSignatureAuthorityRecordVerifier implements AuthorityRecordSignatureVerifier {
  /** Verify one authority record using the signer descriptor authenticated by the trust service. */
  async verify(request: AuthorityRecordSignatureRequest, signature: OpaqueSignatureArtifact): Promise<boolean> {
    try {
      if (!request || !(request.payload instanceof Uint8Array) ||
          request.payload.byteLength === 0 || request.payload.byteLength > 1_048_576) return false;
      if (!request.signer || request.signer.role !== "authority" ||
          !Array.isArray(request.requiredAlgorithms) ||
          request.requiredAlgorithms.length === 0 ||
          request.requiredAlgorithms.length > 8 ||
          new Set(request.requiredAlgorithms).size !== request.requiredAlgorithms.length) return false;
      assertCanonicalUtcTimestamp(request.timestamp, "timestamp");
      if (request.validUntil !== undefined) {
        assertCanonicalUtcTimestamp(request.validUntil, "validUntil");
        if (Date.parse(request.validUntil) <= Date.parse(request.timestamp)) return false;
      }
      if (!Array.isArray(request.signer.algorithmCapabilities) ||
          !Array.isArray(request.signer.verificationKeys) ||
          request.signer.algorithmCapabilities.length !== request.requiredAlgorithms.length ||
          request.signer.verificationKeys.length !== request.requiredAlgorithms.length ||
          !sameSet(request.signer.algorithmCapabilities, request.requiredAlgorithms)) return false;
      if (signature.provider !== "@majikah/majik-signature" ||
          signature.version !== 2 ||
          !(signature.value instanceof Uint8Array) ||
          signature.value.byteLength === 0 ||
          signature.value.byteLength > 262_144) return false;

      const keyByAlgorithm = new Map(request.signer.verificationKeys.map((entry) => [entry.id, entry.publicKey]));
      if (keyByAlgorithm.size !== request.requiredAlgorithms.length) return false;
      const keys = request.requiredAlgorithms.map((algorithm) => {
        const publicKey = keyByAlgorithm.get(algorithm);
        if (!publicKey || typeof publicKey !== "string" || publicKey.length === 0) throw new Error("Trusted authority descriptor omits a required public key.");
        return { id: algorithm, publicKey };
      });
      const record = MajikSignatureRecordV2.fromCBOR(Uint8Array.from(signature.value));
      const algorithms = [...request.requiredAlgorithms].sort();
      if (
        record.signerId !== request.signer.publicKeyFingerprint ||
        record.contentType !== authorityRecordContentType(request.purpose) ||
        record.timestamp !== request.timestamp ||
        record.validUntil !== request.validUntil ||
        record.contentHash.alg !== HASH_ALGORITHM_ID.SHA3_512 ||
        record.algorithms.length !== algorithms.length ||
        !sameSet(record.algorithms, algorithms)
      ) return false;

      const expected: ExpectedSignerV2 = {
        signerId: request.signer.publicKeyFingerprint as ExpectedSignerV2["signerId"],
        keys,
      };
      const result = await MajikSignatureRecordV2.verify(
        Uint8Array.from(request.payload),
        record,
        expected,
        {
          requiredAlgorithms: [...request.requiredAlgorithms] as KeyId[],
          // Record verification is archival: its own signed timestamp controls
          // signature validity, while freshness is enforced by the trust service.
          now: new Date(request.timestamp),
        },
      );
      return result.valid;
    } catch {
      return false;
    }
  }
}

function sameSet(left: readonly string[], right: readonly string[]): boolean {
  const a = [...left].sort();
  const b = [...right].sort();
  return a.length === b.length && a.every((value, index) => value === b[index]);
}
