import type { OpaqueSignatureArtifact } from "../domain/proofs.js";
import type { AuthorityRecordSignatureRequest } from "../domain/authority-records.js";

/** Authority-record signing is purpose-bound and uses only a configured key handle. */
export interface AuthorityRecordSigner {
  readonly identity: AuthorityRecordSignatureRequest["signer"];
  sign(request: Omit<AuthorityRecordSignatureRequest, "signer">): Promise<OpaqueSignatureArtifact>;
}

/** Verifies a record against the signer descriptor already authenticated by the trust chain. */
export interface AuthorityRecordSignatureVerifier {
  verify(request: AuthorityRecordSignatureRequest, signature: OpaqueSignatureArtifact): Promise<boolean>;
}
