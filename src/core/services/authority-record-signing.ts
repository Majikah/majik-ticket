import type {
  AuthorityContextUpdatePayload,
  AuthorityKeyTransition,
  AuthorityManifestPayload,
  SignedAuthorityContextUpdate,
  SignedAuthorityManifest,
  SignedTicketStatusUpdate,
  TicketStatusUpdatePayload,
} from "../domain/authority-records.js";
import type { TicketSignerIdentity, TicketAuthorityIdentity } from "../domain/types.js";
import type { AuthorityRecordSigner } from "../ports/authority-record-crypto.js";
import {
  buildAuthorityContextUpdateSigningBytes,
  buildAuthorityKeyTransitionSigningBytes,
  buildAuthorityManifestSigningBytes,
  buildTicketStatusUpdateSigningBytes,
  validateAuthorityContextUpdatePayload,
  validateAuthorityManifestPayload,
  validateTicketStatusUpdatePayload,
} from "../protocol/v1/authority-records.js";

/** Sign immutable authority manifests and updates using a configured MajikKey handle. */
export async function signAuthorityManifest(
  payload: AuthorityManifestPayload,
  signer: AuthorityRecordSigner,
): Promise<SignedAuthorityManifest> {
  validateAuthorityManifestPayload(payload);
  assertSameAuthoritySigner(payload.signer, signer.identity);
  const signature = await signer.sign({
    purpose: "authority-manifest-v1",
    payload: buildAuthorityManifestSigningBytes(payload),
    timestamp: payload.issuedAt,
    validUntil: payload.validUntil,
    requiredAlgorithms: payload.signer.algorithmCapabilities,
  });
  return Object.freeze({ payload, signature });
}

/**
 * Produce a new key's proof-of-possession before activating its authority key.
 * The old key's manifest authorizes the transition; the new key proves control.
 */
export async function createAuthorityKeyTransition(input: {
  readonly authorityId: AuthorityManifestPayload["authorityId"];
  readonly nextSigner: AuthorityRecordSigner;
  readonly nextAuthority: TicketAuthorityIdentity;
  readonly effectiveAt: string;
  readonly manifestIssuedAt: string;
  readonly previousManifestRevision: number;
}): Promise<AuthorityKeyTransition> {
  assertAuthorityIdentity(input.nextSigner.identity, input.nextAuthority, input.authorityId);
  const proofOfPossession = await input.nextSigner.sign({
    purpose: "authority-key-transition-v1",
    payload: buildAuthorityKeyTransitionSigningBytes({
      authorityId: input.authorityId,
      nextSigner: input.nextSigner.identity,
      nextAuthority: input.nextAuthority,
      effectiveAt: input.effectiveAt,
      previousManifestRevision: input.previousManifestRevision,
    }),
    timestamp: input.manifestIssuedAt,
    requiredAlgorithms: input.nextSigner.identity.algorithmCapabilities,
  });
  return Object.freeze({
    nextSigner: input.nextSigner.identity,
    nextAuthority: input.nextAuthority,
    effectiveAt: input.effectiveAt,
    proofOfPossession,
  });
}

/** Sign a validated cumulative ticket-status update with the authority record signer. */
export async function signTicketStatusUpdate(
  payload: TicketStatusUpdatePayload,
  signer: AuthorityRecordSigner,
): Promise<SignedTicketStatusUpdate> {
  validateTicketStatusUpdatePayload(payload);
  assertSameAuthoritySigner(payload.signer, signer.identity);
  const signature = await signer.sign({
    purpose: "ticket-status-update-v1",
    payload: buildTicketStatusUpdateSigningBytes(payload),
    timestamp: payload.issuedAt,
    validUntil: payload.validUntil,
    requiredAlgorithms: payload.signer.algorithmCapabilities,
  });
  return Object.freeze({ payload, signature });
}

/** Sign a validated profile-context update with the authority record signer. */
export async function signAuthorityContextUpdate(
  payload: AuthorityContextUpdatePayload,
  signer: AuthorityRecordSigner,
): Promise<SignedAuthorityContextUpdate> {
  validateAuthorityContextUpdatePayload(payload);
  assertSameAuthoritySigner(payload.signer, signer.identity);
  const signature = await signer.sign({
    purpose: "authority-context-update-v1",
    payload: buildAuthorityContextUpdateSigningBytes(payload),
    timestamp: payload.issuedAt,
    validUntil: payload.validUntil,
    requiredAlgorithms: payload.signer.algorithmCapabilities,
  });
  return Object.freeze({ payload, signature });
}

function assertSameAuthoritySigner(expected: TicketSignerIdentity, actual: TicketSignerIdentity): void {
  if (
    expected.role !== "authority" ||
    actual.role !== "authority" ||
    expected.signerId !== actual.signerId ||
    expected.keyId !== actual.keyId ||
    expected.publicKeyFingerprint !== actual.publicKeyFingerprint ||
    !sameSet(expected.algorithmCapabilities, actual.algorithmCapabilities) ||
    !sameVerificationKeys(expected, actual)
  ) {
    throw new TypeError("Authority record payload signer does not match the configured AuthorityRecordSigner.");
  }
}

function assertAuthorityIdentity(
  signer: TicketSignerIdentity,
  authority: TicketAuthorityIdentity,
  authorityId: string,
): void {
  if (
    authority.authorityId !== authorityId ||
    authority.keyId !== signer.keyId ||
    authority.publicKeyFingerprint !== signer.publicKeyFingerprint ||
    !sameSet(authority.algorithmCapabilities, signer.algorithmCapabilities) ||
    !(authority.publicKey instanceof Uint8Array) ||
    authority.publicKey.byteLength !== 32
  ) throw new TypeError("Authority X25519 identity does not match the replacement authority signing key.");
}

function sameSet(left: readonly string[], right: readonly string[]): boolean {
  const a = [...left].sort();
  const b = [...right].sort();
  return a.length === b.length && a.every((value, index) => value === b[index]);
}

function sameVerificationKeys(left: TicketSignerIdentity, right: TicketSignerIdentity): boolean {
  const a = [...left.verificationKeys].sort((x, y) => x.id.localeCompare(y.id));
  const b = [...right.verificationKeys].sort((x, y) => x.id.localeCompare(y.id));
  return a.length === b.length && a.every((entry, index) =>
    entry.id === b[index]?.id && entry.publicKey === b[index]?.publicKey
  );
}
