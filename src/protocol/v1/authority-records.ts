import { HASH_ALGORITHM_ID } from "@majikah/majik-signature";
import type { DeterministicCborValue } from "../../cbor/deterministic-cbor.js";
import { decodeDeterministicCbor, encodeDeterministicCbor } from "../../cbor/deterministic-cbor.js";
import { createTicketDigest, assertTicketDigest, type TicketDigest } from "../../identity/digests.js";
import { parseAuthorityId, parseAuthorityKeyId, parseIssuerId, parseMajikKeyFingerprint, parseSignerId, parseTicketId } from "../../identity/ids.js";
import { MajikTicketValidationError, MAJIK_TICKET_ERROR } from "../../errors/errors.js";
import { assertCanonicalUtcTimestamp, assertPositiveInteger, assertJsonValue, isPlainRecord } from "../../validation/common.js";
import { validateUsagePolicy } from "../../validation/ticket.js";
import type {
  AuthorityContextUpdatePayload,
  AuthorityIssuerDelegation,
  AuthorityManifestPayload,
  AuthorityTrustAnchor,
  AuthorityTrustBundle,
  SignedAuthorityContextUpdate,
  SignedAuthorityManifest,
  SignedTicketStatusUpdate,
  TicketStatusUpdatePayload,
} from "../../domain/authority-records.js";
import type { AuthoritySignerRosterSnapshot } from "../../ports/authority-manifest.js";
import type { TicketSignerIdentity } from "../../domain/types.js";
import type { OpaqueSignatureArtifact } from "../../domain/proofs.js";

const MANIFEST_DOMAIN = new TextEncoder().encode("MajikTicket/MJKTIX/V1/authority-manifest\0");
const KEY_TRANSITION_DOMAIN = new TextEncoder().encode("MajikTicket/MJKTIX/V1/authority-key-transition\0");
const STATUS_DOMAIN = new TextEncoder().encode("MajikTicket/MJKTIX/V1/ticket-status-update\0");
const CONTEXT_DOMAIN = new TextEncoder().encode("MajikTicket/MJKTIX/V1/authority-context-update\0");
const TRUST_BUNDLE_DOMAIN = new TextEncoder().encode("MajikTicket/MJKTIX/V1/authority-trust-bundle\0");
const MAX_AUTHORITY_BUNDLE_BYTES = 4_194_304;
const MAX_AUTHORITY_RECORDS = 16_000;

type CborMap = ReadonlyMap<string | number, DeterministicCborValue>;

function fail(field: string, message: string, code = MAJIK_TICKET_ERROR.INVALID_TICKET): never {
  throw new MajikTicketValidationError(message, field, code);
}

function concat(prefix: Uint8Array, body: Uint8Array): Uint8Array {
  const output = new Uint8Array(prefix.byteLength + body.byteLength);
  output.set(prefix, 0);
  output.set(body, prefix.byteLength);
  return output;
}

function map(entries: readonly (readonly [string | number, DeterministicCborValue])[]): Map<string | number, DeterministicCborValue> {
  return new Map(entries);
}

function requireMap(value: unknown, field: string): CborMap {
  if (!(value instanceof Map)) fail(field, field + " must be a CBOR map.");
  return value as CborMap;
}

function requireText(value: unknown, field: string, maxLength = 512): string {
  if (typeof value !== "string" || value.length === 0 || value.length > maxLength || value.trim() !== value) {
    fail(field, field + " must be a bounded non-empty string.");
  }
  return value;
}

function requireInteger(value: unknown, field: string): number {
  if (typeof value !== "number" || !Number.isSafeInteger(value)) fail(field, field + " must be a safe integer.");
  return value;
}

function requireBytes(value: unknown, field: string, maxLength = 262_144): Uint8Array {
  if (!(value instanceof Uint8Array) || value.byteLength === 0 || value.byteLength > maxLength) {
    fail(field, field + " must be a non-empty bounded byte string.");
  }
  return Uint8Array.from(value);
}

function exactKeys(value: CborMap, keys: readonly (string | number)[], field: string): void {
  if (value.size !== keys.length || keys.some((key) => !value.has(key))) {
    fail(field, field + " contains missing or unexpected fields.");
  }
}

function digestToCbor(digest: TicketDigest | undefined): DeterministicCborValue {
  if (!digest) return null;
  assertTicketDigest(digest, "digest");
  const encoded = digest.toCBOR();
  return map([["alg", encoded.alg], ["hash", Uint8Array.from(encoded.hash)]]);
}

function digestFromCbor(value: unknown, field: string): TicketDigest | undefined {
  if (value === null) return undefined;
  const encoded = requireMap(value, field);
  exactKeys(encoded, ["alg", "hash"], field);
  const alg = requireText(encoded.get("alg"), field + ".alg", 128);
  const hash = requireBytes(encoded.get("hash"), field + ".hash", 128);
  try {
    const { MajikHash } = requireMajikHash();
    const digest = MajikHash.fromCBOR({ alg, hash });
    assertTicketDigest(digest, field);
    return digest;
  } catch (cause) {
    if (cause instanceof MajikTicketValidationError) throw cause;
    fail(field, "Digest encoding is unsupported or malformed.");
  }
}

/** Reuse Majik Signature's public hash API without defining a second digest type. */
function requireMajikHash(): typeof import("@majikah/majik-signature") {
  // Static namespace import is used below by bundlers; this helper only narrows the type.
  return MajikSignatureModule;
}

import * as MajikSignatureModule from "@majikah/majik-signature";

function signerToCbor(signer: TicketSignerIdentity): DeterministicCborValue {
  validateSignerIdentity(signer, "signer");
  const keys = [...signer.verificationKeys].sort((a, b) => compareText(a.id, b.id)).map((entry) =>
    map([[0, entry.id], [1, entry.publicKey]]),
  );
  return map([
    [0, signer.signerId],
    [1, signer.role],
    [2, signer.keyId],
    [3, signer.publicKeyFingerprint],
    [4, [...signer.algorithmCapabilities].sort(compareText)],
    [5, keys],
    [6, signer.principalId ?? null],
    [7, [...(signer.scopes ?? [])].sort(compareText)],
    [8, signer.notBefore ?? null],
    [9, signer.expiresAt ?? null],
  ]);
}

function signerFromCbor(input: unknown, field: string): TicketSignerIdentity {
  const value = requireMap(input, field);
  exactKeys(value, [0,1,2,3,4,5,6,7,8,9], field);
  const capabilities = value.get(4);
  const keys = value.get(5);
  const scopes = value.get(7);
  if (!Array.isArray(capabilities) || !Array.isArray(keys) || !Array.isArray(scopes)) fail(field, "Signer arrays are malformed.");
  const algorithmCapabilities = capabilities.map((entry, index) => requireText(entry, field + ".algorithmCapabilities[" + index + "]", 128)) as TicketSignerIdentity["algorithmCapabilities"];
  const verificationKeys = keys.map((entry, index) => {
    const key = requireMap(entry, field + ".verificationKeys[" + index + "]");
    exactKeys(key, [0,1], field + ".verificationKeys[" + index + "]");
    return Object.freeze({
      id: requireText(key.get(0), field + ".verificationKeys.id", 128) as TicketSignerIdentity["verificationKeys"][number]["id"],
      publicKey: requireText(key.get(1), field + ".verificationKeys.publicKey", 16_384),
    });
  });
  const rawRole = requireText(value.get(1), field + ".role", 32);
  if (rawRole !== "authority" && rawRole !== "issuer" && rawRole !== "staff" && rawRole !== "holder") fail(field + ".role", "Unsupported signer role.");
  const principal = value.get(6);
  const notBefore = value.get(8);
  const expiresAt = value.get(9);
  const identity: TicketSignerIdentity = Object.freeze({
    signerId: parseSignerId(value.get(0)),
    role: rawRole,
    keyId: parseAuthorityKeyId(value.get(2)),
    publicKeyFingerprint: parseMajikKeyFingerprint(value.get(3), field + ".publicKeyFingerprint"),
    algorithmCapabilities: Object.freeze(algorithmCapabilities),
    verificationKeys: Object.freeze(verificationKeys),
    ...(principal !== null ? { principalId: requireText(principal, field + ".principalId", 256) as TicketSignerIdentity["principalId"] } : {}),
    ...(scopes.length ? { scopes: Object.freeze(scopes.map((entry, index) => requireText(entry, field + ".scopes[" + index + "]", 128))) } : {}),
    ...(notBefore !== null ? { notBefore: requireText(notBefore, field + ".notBefore", 32) } : {}),
    ...(expiresAt !== null ? { expiresAt: requireText(expiresAt, field + ".expiresAt", 32) } : {}),
  });
  validateSignerIdentity(identity, field);
  return identity;
}

function validateSignerIdentity(signer: TicketSignerIdentity, field: string): void {
  if (!signer || typeof signer !== "object") fail(field, "Signer identity is required.");
  parseSignerId(signer.signerId);
  parseAuthorityKeyId(signer.keyId);
  parseMajikKeyFingerprint(signer.publicKeyFingerprint, field + ".publicKeyFingerprint");
  if (!Array.isArray(signer.algorithmCapabilities) || signer.algorithmCapabilities.length === 0 ||
      signer.algorithmCapabilities.length > 8 || new Set(signer.algorithmCapabilities).size !== signer.algorithmCapabilities.length) {
    fail(field + ".algorithmCapabilities", "Signer algorithm capabilities must be a unique non-empty bounded list.");
  }
  if (!Array.isArray(signer.verificationKeys) || signer.verificationKeys.length !== signer.algorithmCapabilities.length) {
    fail(field + ".verificationKeys", "Signer must provide exactly one public key per algorithm capability.");
  }
  const ids = signer.verificationKeys.map((entry) => entry.id);
  if (new Set(ids).size !== ids.length || signer.algorithmCapabilities.some((algorithm) => !ids.includes(algorithm))) {
    fail(field + ".verificationKeys", "Signer public keys must correspond exactly to its algorithm capabilities.");
  }
  if (signer.principalId !== undefined && (typeof signer.principalId !== "string" || signer.principalId.length === 0 || signer.principalId.length > 256)) {
    fail(field + ".principalId", "Signer principal ID is invalid.");
  }
  if (signer.notBefore !== undefined) assertCanonicalUtcTimestamp(signer.notBefore, field + ".notBefore");
  if (signer.expiresAt !== undefined) assertCanonicalUtcTimestamp(signer.expiresAt, field + ".expiresAt");
}

function rosterToCbor(roster: AuthoritySignerRosterSnapshot): DeterministicCborValue {
  const signers = [...roster.signers].sort((a, b) => compareText(a.signerId, b.signerId)).map(signerToCbor);
  const groups = [...roster.groups].sort((a, b) => compareText(a.groupId, b.groupId)).map((group) =>
    map([[0, group.groupId], [1, [...group.signerIds].sort(compareText)]]),
  );
  return map([
    [0, roster.authorityId],
    [1, roster.version],
    [2, roster.issuedAt],
    [3, roster.expiresAt ?? null],
    [4, digestToCbor(roster.digest)],
    [5, signers],
    [6, groups],
  ]);
}

function rosterFromCbor(input: unknown): AuthoritySignerRosterSnapshot {
  const value = requireMap(input, "manifest.roster");
  exactKeys(value, [0,1,2,3,4,5,6], "manifest.roster");
  const signers = value.get(5);
  const groups = value.get(6);
  if (!Array.isArray(signers) || !Array.isArray(groups)) fail("manifest.roster", "Roster signers/groups must be arrays.");
  const rosterDigest = digestFromCbor(value.get(4), "manifest.roster.digest");
  if (!rosterDigest) fail("manifest.roster.digest", "Roster digest is required.");
  const expiresAt = value.get(3);
  const result: AuthoritySignerRosterSnapshot = Object.freeze({
    authorityId: parseAuthorityId(value.get(0)),
    version: requireText(value.get(1), "manifest.roster.version", 128),
    issuedAt: requireText(value.get(2), "manifest.roster.issuedAt", 32),
    ...(expiresAt !== null ? { expiresAt: requireText(expiresAt, "manifest.roster.expiresAt", 32) } : {}),
    digest: rosterDigest,
    signers: Object.freeze(signers.map((entry, index) => signerFromCbor(entry, "manifest.roster.signers[" + index + "]"))),
    groups: Object.freeze(groups.map((entry, index) => {
      const group = requireMap(entry, "manifest.roster.groups[" + index + "]");
      exactKeys(group, [0,1], "manifest.roster.groups[" + index + "]");
      const members = group.get(1);
      if (!Array.isArray(members)) fail("manifest.roster.groups", "Group signerIds must be an array.");
      return Object.freeze({
        groupId: requireText(group.get(0), "manifest.roster.groups.groupId", 128),
        signerIds: Object.freeze(members.map((member, memberIndex) => parseSignerId(requireText(member, "manifest.roster.groups.signerIds[" + memberIndex + "]", 128)))),
      });
    })),
  });
  return result;
}

function signatureToCbor(signature: OpaqueSignatureArtifact): DeterministicCborValue {
  if (!signature || signature.provider !== "@majikah/majik-signature" || signature.version !== 2 ||
      !(signature.value instanceof Uint8Array) || signature.value.byteLength === 0 || signature.value.byteLength > 262_144) {
    fail("signature", "Authority record signature must be a bounded Majik Signature V2 CBOR artifact.");
  }
  return map([[0, signature.provider], [1, signature.version], [2, Uint8Array.from(signature.value)]]);
}

function signatureFromCbor(input: unknown, field: string): OpaqueSignatureArtifact {
  const value = requireMap(input, field);
  exactKeys(value, [0,1,2], field);
  const provider = requireText(value.get(0), field + ".provider", 128);
  const version = requireInteger(value.get(1), field + ".version");
  if (provider !== "@majikah/majik-signature" || version !== 2) fail(field, "Unsupported authority record signature provider/version.");
  return Object.freeze({ provider, version: 2, value: requireBytes(value.get(2), field + ".value") });
}

function delegationToCbor(item: AuthorityIssuerDelegation): DeterministicCborValue {
  return map([
    [0, item.issuerId],
    [1, item.signerId],
    [2, [...item.scopes].sort(compareText)],
    [3, item.notBefore],
    [4, item.expiresAt],
  ]);
}

function delegationFromCbor(input: unknown, field: string): AuthorityIssuerDelegation {
  const value = requireMap(input, field);
  exactKeys(value, [0,1,2,3,4], field);
  const scopes = value.get(2);
  if (!Array.isArray(scopes)) fail(field + ".scopes", "Delegation scopes must be an array.");
  return Object.freeze({
    issuerId: parseIssuerId(value.get(0)),
    signerId: parseSignerId(value.get(1)),
    scopes: Object.freeze(scopes.map((scope, index) => requireText(scope, field + ".scopes[" + index + "]", 128))),
    notBefore: requireText(value.get(3), field + ".notBefore", 32),
    expiresAt: requireText(value.get(4), field + ".expiresAt", 32),
  });
}

function policyToCbor(policy: AuthorityManifestPayload["policy"]): DeterministicCborValue {
  return map([
    [0, policy.statusMaxAgeMs],
    [1, policy.contextMaxAgeMs],
    [2, policy.maxClockSkewMs],
    [3, policy.auditRetentionDays],
    [4, policy.receiptRetentionDays],
  ]);
}

function policyFromCbor(input: unknown): AuthorityManifestPayload["policy"] {
  const value = requireMap(input, "manifest.policy");
  exactKeys(value, [0,1,2,3,4], "manifest.policy");
  return Object.freeze({
    statusMaxAgeMs: requireInteger(value.get(0), "manifest.policy.statusMaxAgeMs"),
    contextMaxAgeMs: requireInteger(value.get(1), "manifest.policy.contextMaxAgeMs"),
    maxClockSkewMs: requireInteger(value.get(2), "manifest.policy.maxClockSkewMs"),
    auditRetentionDays: requireInteger(value.get(3), "manifest.policy.auditRetentionDays"),
    receiptRetentionDays: requireInteger(value.get(4), "manifest.policy.receiptRetentionDays"),
  });
}

function keyTransitionToCbor(value: AuthorityManifestPayload["keyTransition"]): DeterministicCborValue {
  if (!value) return null;
  return map([[0, signerToCbor(value.nextSigner)], [1, value.effectiveAt], [2, signatureToCbor(value.proofOfPossession)]]);
}

function keyTransitionFromCbor(input: unknown): NonNullable<AuthorityManifestPayload["keyTransition"]> | undefined {
  if (input === null) return undefined;
  const value = requireMap(input, "manifest.keyTransition");
  exactKeys(value, [0,1,2], "manifest.keyTransition");
  return Object.freeze({
    nextSigner: signerFromCbor(value.get(0), "manifest.keyTransition.nextSigner"),
    effectiveAt: requireText(value.get(1), "manifest.keyTransition.effectiveAt", 32),
    proofOfPossession: signatureFromCbor(value.get(2), "manifest.keyTransition.proofOfPossession"),
  });
}

function manifestPayloadToCbor(payload: AuthorityManifestPayload): DeterministicCborValue {
  validateAuthorityManifestPayload(payload);
  return map([
    [0, payload.schema],
    [1, payload.version],
    [2, payload.authorityId],
    [3, payload.revision],
    [4, digestToCbor(payload.previousDigest)],
    [5, payload.issuedAt],
    [6, payload.validUntil],
    [7, signerToCbor(payload.signer)],
    [8, rosterToCbor(payload.roster)],
    [9, [...payload.issuerDelegations].sort((a, b) => compareText(a.issuerId, b.issuerId)).map(delegationToCbor)],
    [10, [...payload.metadataOrigins].sort(compareText)],
    [11, policyToCbor(payload.policy)],
    [12, keyTransitionToCbor(payload.keyTransition)],
  ]);
}

function manifestPayloadFromCbor(input: unknown): AuthorityManifestPayload {
  const value = requireMap(input, "manifest");
  exactKeys(value, [0,1,2,3,4,5,6,7,8,9,10,11,12], "manifest");
  const delegations = value.get(9);
  const origins = value.get(10);
  if (!Array.isArray(delegations) || !Array.isArray(origins)) fail("manifest", "Delegations and metadata origins must be arrays.");
  const previousDigest = digestFromCbor(value.get(4), "manifest.previousDigest");
  const payload: AuthorityManifestPayload = Object.freeze({
    schema: requireText(value.get(0), "manifest.schema", 64) as AuthorityManifestPayload["schema"],
    version: requireInteger(value.get(1), "manifest.version") as AuthorityManifestPayload["version"],
    authorityId: parseAuthorityId(value.get(2)),
    revision: requireInteger(value.get(3), "manifest.revision"),
    ...(previousDigest ? { previousDigest } : {}),
    issuedAt: requireText(value.get(5), "manifest.issuedAt", 32),
    validUntil: requireText(value.get(6), "manifest.validUntil", 32),
    signer: signerFromCbor(value.get(7), "manifest.signer"),
    roster: rosterFromCbor(value.get(8)),
    issuerDelegations: Object.freeze(delegations.map((entry, index) => delegationFromCbor(entry, "manifest.issuerDelegations[" + index + "]"))),
    metadataOrigins: Object.freeze(origins.map((entry, index) => requireText(entry, "manifest.metadataOrigins[" + index + "]", 512))),
    policy: policyFromCbor(value.get(11)),
    ...(keyTransitionFromCbor(value.get(12)) ? { keyTransition: keyTransitionFromCbor(value.get(12))! } : {}),
  });
  validateAuthorityManifestPayload(payload);
  return payload;
}

/** Strictly validate an authority manifest before signing or accepting it. */
export function validateAuthorityManifestPayload(payload: AuthorityManifestPayload): void {
  if (!payload || payload.schema !== "MJKTIX-AUTHORITY-MANIFEST" || payload.version !== 1) fail("manifest", "Unsupported authority manifest schema/version.");
  parseAuthorityId(payload.authorityId);
  assertPositiveInteger(payload.revision, "manifest.revision");
  assertCanonicalUtcTimestamp(payload.issuedAt, "manifest.issuedAt");
  assertCanonicalUtcTimestamp(payload.validUntil, "manifest.validUntil");
  if (Date.parse(payload.validUntil) <= Date.parse(payload.issuedAt)) fail("manifest.validUntil", "Manifest validUntil must be after issuedAt.");
  if ((payload.revision === 1) !== (payload.previousDigest === undefined)) fail("manifest.previousDigest", "Revision 1 must omit previousDigest; later revisions must include it.");
  if (payload.previousDigest) assertTicketDigest(payload.previousDigest, "manifest.previousDigest");
  validateSignerIdentity(payload.signer, "manifest.signer");
  if (payload.signer.role !== "authority" || (payload.signer.principalId !== undefined && payload.signer.principalId !== payload.authorityId)) {
    fail("manifest.signer", "Manifest signer must be an authority key belonging to this authority.", MAJIK_TICKET_ERROR.UNTRUSTED_AUTHORITY);
  }
  if (payload.roster.authorityId !== payload.authorityId) fail("manifest.roster.authorityId", "Roster authority does not match manifest authority.");
  assertCanonicalUtcTimestamp(payload.roster.issuedAt, "manifest.roster.issuedAt");
  if (payload.roster.expiresAt !== undefined) assertCanonicalUtcTimestamp(payload.roster.expiresAt, "manifest.roster.expiresAt");
  assertTicketDigest(payload.roster.digest, "manifest.roster.digest");
  const authorityInRoster = payload.roster.signers.some((signer) => signer.signerId === payload.signer.signerId &&
    signer.role === "authority" && signer.keyId === payload.signer.keyId &&
    signer.publicKeyFingerprint === payload.signer.publicKeyFingerprint);
  if (!authorityInRoster) fail("manifest.roster", "Active manifest signer must appear in the authenticated authority roster.");
  if (payload.roster.signers.length > 256 || payload.roster.groups.length > 128) fail("manifest.roster", "Roster exceeds manifest limits.", MAJIK_TICKET_ERROR.INPUT_LIMIT_EXCEEDED);
  if (payload.issuerDelegations.length > 1024) fail("manifest.issuerDelegations", "Delegation list exceeds manifest limit.", MAJIK_TICKET_ERROR.INPUT_LIMIT_EXCEEDED);
  const delegated = new Set<string>();
  for (const item of payload.issuerDelegations) {
    parseIssuerId(item.issuerId);
    parseSignerId(item.signerId);
    if (delegated.has(item.issuerId)) fail("manifest.issuerDelegations", "Each issuer may have only one current delegation entry.");
    delegated.add(item.issuerId);
    if (!Array.isArray(item.scopes) || item.scopes.length === 0 || item.scopes.length > 64 ||
        new Set(item.scopes).size !== item.scopes.length ||
        item.scopes.some((scope) => typeof scope !== "string" || scope.length === 0 || scope.length > 128)) {
      fail("manifest.issuerDelegations.scopes", "Delegation scopes must be a unique non-empty bounded list.");
    }
    assertCanonicalUtcTimestamp(item.notBefore, "manifest.issuerDelegations.notBefore");
    assertCanonicalUtcTimestamp(item.expiresAt, "manifest.issuerDelegations.expiresAt");
    if (Date.parse(item.expiresAt) <= Date.parse(item.notBefore)) fail("manifest.issuerDelegations", "Delegation expiry must be after notBefore.");
    const signer = payload.roster.signers.find((entry) => entry.signerId === item.signerId);
    if (!signer || signer.role !== "issuer" || signer.principalId !== item.issuerId) fail("manifest.issuerDelegations.signerId", "Delegation must reference an issuer-role signer for the same issuer principal.");
  }
  if (!Array.isArray(payload.metadataOrigins) || payload.metadataOrigins.length > 128 || new Set(payload.metadataOrigins).size !== payload.metadataOrigins.length) {
    fail("manifest.metadataOrigins", "Metadata origins must be a unique bounded list.");
  }
  for (const origin of payload.metadataOrigins) {
    let parsed: URL;
    try { parsed = new URL(origin); } catch { fail("manifest.metadataOrigins", "Metadata refresh origin must be an absolute HTTPS origin."); }
    if (parsed!.protocol !== "https:" || parsed!.origin !== origin || parsed!.username || parsed!.password || parsed!.pathname !== "/" || parsed!.search || parsed!.hash) {
      fail("manifest.metadataOrigins", "Metadata refresh origins must be exact HTTPS origins without credentials, paths, query, or fragments.");
    }
  }
  const policy = payload.policy;
  for (const [field, value, max] of [
    ["statusMaxAgeMs", policy.statusMaxAgeMs, 31_536_000_000],
    ["contextMaxAgeMs", policy.contextMaxAgeMs, 31_536_000_000],
    ["maxClockSkewMs", policy.maxClockSkewMs, 300_000],
    ["auditRetentionDays", policy.auditRetentionDays, 36_500],
    ["receiptRetentionDays", policy.receiptRetentionDays, 36_500],
  ] as const) {
    if (!Number.isSafeInteger(value) || value <= 0 || value > max) fail("manifest.policy." + field, "Manifest policy value is outside the supported bound.");
  }
  if (payload.keyTransition) {
    validateSignerIdentity(payload.keyTransition.nextSigner, "manifest.keyTransition.nextSigner");
    if (payload.keyTransition.nextSigner.role !== "authority" ||
        (payload.keyTransition.nextSigner.principalId !== undefined && payload.keyTransition.nextSigner.principalId !== payload.authorityId) ||
        payload.keyTransition.nextSigner.publicKeyFingerprint === payload.signer.publicKeyFingerprint) {
      fail("manifest.keyTransition.nextSigner", "Key transition must identify a distinct authority key for the same authority.");
    }
    assertCanonicalUtcTimestamp(payload.keyTransition.effectiveAt, "manifest.keyTransition.effectiveAt");
    if (Date.parse(payload.keyTransition.effectiveAt) < Date.parse(payload.issuedAt)) fail("manifest.keyTransition.effectiveAt", "Key transition cannot take effect before its authorizing manifest is issued.");
    const nextInRoster = payload.roster.signers.some((entry) => entry.signerId === payload.keyTransition!.nextSigner.signerId &&
      entry.keyId === payload.keyTransition!.nextSigner.keyId &&
      entry.publicKeyFingerprint === payload.keyTransition!.nextSigner.publicKeyFingerprint &&
      entry.role === "authority");
    if (!nextInRoster) fail("manifest.keyTransition.nextSigner", "Next authority key must be enrolled in the same signed manifest roster.");
    signatureToCbor(payload.keyTransition.proofOfPossession);
  }
}

/** Build exact domain-separated bytes for a manifest's authority signature. */
export function buildAuthorityManifestSigningBytes(payload: AuthorityManifestPayload): Uint8Array {
  return concat(MANIFEST_DOMAIN, encodeDeterministicCbor(manifestPayloadToCbor(payload)));
}

/** Build bytes for the new authority key's proof-of-possession. */
export function buildAuthorityKeyTransitionSigningBytes(input: {
  readonly authorityId: AuthorityManifestPayload["authorityId"];
  readonly nextSigner: TicketSignerIdentity;
  readonly effectiveAt: string;
  readonly previousManifestRevision: number;
}): Uint8Array {
  parseAuthorityId(input.authorityId);
  validateSignerIdentity(input.nextSigner, "keyTransition.nextSigner");
  if (input.nextSigner.role !== "authority") fail("keyTransition.nextSigner", "Next signer must have authority role.");
  assertCanonicalUtcTimestamp(input.effectiveAt, "keyTransition.effectiveAt");
  assertPositiveInteger(input.previousManifestRevision, "keyTransition.previousManifestRevision");
  const body = encodeDeterministicCbor(map([
    [0, "MJKTIX-AUTHORITY-KEY-TRANSITION"],
    [1, 1],
    [2, input.authorityId],
    [3, signerToCbor(input.nextSigner)],
    [4, input.effectiveAt],
    [5, input.previousManifestRevision],
  ]));
  return concat(KEY_TRANSITION_DOMAIN, body);
}

/** Serialize the signed manifest and include the signature in the chain digest. */
export function serializeSignedAuthorityManifest(manifest: SignedAuthorityManifest): Uint8Array {
  validateAuthorityManifestPayload(manifest.payload);
  return encodeDeterministicCbor(map([
    [0, manifestPayloadToCbor(manifest.payload)],
    [1, signatureToCbor(manifest.signature)],
  ]));
}

/** Digest of the complete signed manifest, used by the next revision's predecessor link. */
export function digestSignedAuthorityManifest(manifest: SignedAuthorityManifest): TicketDigest {
  return createTicketDigest(serializeSignedAuthorityManifest(manifest), HASH_ALGORITHM_ID.SHA3_512);
}

function statusPayloadToCbor(payload: TicketStatusUpdatePayload): DeterministicCborValue {
  validateTicketStatusUpdatePayload(payload);
  return map([
    [0, payload.schema],
    [1, payload.version],
    [2, payload.authorityId],
    [3, payload.revision],
    [4, digestToCbor(payload.previousDigest)],
    [5, payload.issuedAt],
    [6, payload.validUntil],
    [7, signerToCbor(payload.signer)],
    [8, [...payload.revokedTickets].sort((a, b) => compareText(a.ticketId, b.ticketId)).map((entry) =>
      map([[0, entry.ticketId], [1, entry.revokedAt], [2, entry.reason ?? null]]),
    )],
  ]);
}

/** Validate a cumulative status snapshot. Revocation is irreversible. */
export function validateTicketStatusUpdatePayload(payload: TicketStatusUpdatePayload): void {
  if (!payload || payload.schema !== "MJKTIX-TICKET-STATUS" || payload.version !== 1) fail("status", "Unsupported ticket status schema/version.");
  parseAuthorityId(payload.authorityId);
  assertPositiveInteger(payload.revision, "status.revision");
  if ((payload.revision === 1) !== (payload.previousDigest === undefined)) fail("status.previousDigest", "Revision 1 must omit previousDigest; later revisions must include it.");
  if (payload.previousDigest) assertTicketDigest(payload.previousDigest, "status.previousDigest");
  assertCanonicalUtcTimestamp(payload.issuedAt, "status.issuedAt");
  assertCanonicalUtcTimestamp(payload.validUntil, "status.validUntil");
  if (Date.parse(payload.validUntil) <= Date.parse(payload.issuedAt)) fail("status.validUntil", "Status validUntil must be after issuedAt.");
  validateSignerIdentity(payload.signer, "status.signer");
  if (payload.signer.role !== "authority") fail("status.signer", "Status signer must have authority role.");
  if (payload.revokedTickets.length > 100_000) fail("status.revokedTickets", "Status snapshot exceeds its entry limit.", MAJIK_TICKET_ERROR.INPUT_LIMIT_EXCEEDED);
  let previous = "";
  for (const entry of [...payload.revokedTickets].sort((a, b) => compareText(a.ticketId, b.ticketId))) {
    parseTicketId(entry.ticketId);
    assertCanonicalUtcTimestamp(entry.revokedAt, "status.revokedAt");
    if (Date.parse(entry.revokedAt) > Date.parse(payload.issuedAt)) fail("status.revokedAt", "Revocation cannot be issued in the future relative to its snapshot.");
    if (previous === entry.ticketId) fail("status.revokedTickets", "A ticket may appear only once in a status snapshot.");
    previous = entry.ticketId;
    if (entry.reason !== undefined && (typeof entry.reason !== "string" || entry.reason.length > 512)) fail("status.reason", "Revocation reason exceeds its length limit.");
  }
}

/** Canonical signed bytes for a ticket status snapshot. */
export function buildTicketStatusUpdateSigningBytes(payload: TicketStatusUpdatePayload): Uint8Array {
  return concat(STATUS_DOMAIN, encodeDeterministicCbor(statusPayloadToCbor(payload)));
}

/** Serialize a signed ticket status snapshot. */
export function serializeSignedTicketStatusUpdate(update: SignedTicketStatusUpdate): Uint8Array {
  return encodeDeterministicCbor(map([[0, statusPayloadToCbor(update.payload)], [1, signatureToCbor(update.signature)]]));
}

/** Digest of complete signed status snapshot. */
export function digestSignedTicketStatusUpdate(update: SignedTicketStatusUpdate): TicketDigest {
  return createTicketDigest(serializeSignedTicketStatusUpdate(update), HASH_ALGORITHM_ID.SHA3_512);
}

function contextPayloadToCbor(payload: AuthorityContextUpdatePayload): DeterministicCborValue {
  validateAuthorityContextUpdatePayload(payload);
  return map([
    [0, payload.schema],
    [1, payload.version],
    [2, payload.authorityId],
    [3, payload.profile.id],
    [4, payload.profile.version],
    [5, payload.revision],
    [6, digestToCbor(payload.previousDigest)],
    [7, payload.issuedAt],
    [8, payload.effectiveAt],
    [9, payload.validUntil],
    [10, signerToCbor(payload.signer)],
    [11, payload.state],
    [12, jsonToCbor(payload.payload)],
  ]);
}

function jsonToCbor(value: unknown): DeterministicCborValue {
  if (value === null || typeof value === "string" || typeof value === "boolean" || typeof value === "number") return value;
  if (Array.isArray(value)) return value.map(jsonToCbor);
  if (isPlainRecord(value)) return map(Object.keys(value).sort(compareText).map((key) => [key, jsonToCbor(value[key])] as const));
  fail("context.payload", "Context payload must be JSON-compatible data.");
}

/** Validate a signed authority-context snapshot. */
export function validateAuthorityContextUpdatePayload(payload: AuthorityContextUpdatePayload): void {
  if (!payload || payload.schema !== "MJKTIX-AUTHORITY-CONTEXT" || payload.version !== 1) fail("context", "Unsupported authority-context schema/version.");
  parseAuthorityId(payload.authorityId);
  if (!payload.profile || typeof payload.profile.id !== "string" || payload.profile.id.length === 0 ||
      !Number.isSafeInteger(payload.profile.version) || payload.profile.version <= 0) fail("context.profile", "Context profile descriptor is invalid.");
  assertPositiveInteger(payload.revision, "context.revision");
  if ((payload.revision === 1) !== (payload.previousDigest === undefined)) fail("context.previousDigest", "Revision 1 must omit previousDigest; later revisions must include it.");
  if (payload.previousDigest) assertTicketDigest(payload.previousDigest, "context.previousDigest");
  assertCanonicalUtcTimestamp(payload.issuedAt, "context.issuedAt");
  assertCanonicalUtcTimestamp(payload.effectiveAt, "context.effectiveAt");
  assertCanonicalUtcTimestamp(payload.validUntil, "context.validUntil");
  if (Date.parse(payload.effectiveAt) < Date.parse(payload.issuedAt) || Date.parse(payload.validUntil) <= Date.parse(payload.issuedAt)) fail("context", "Context effective/expiry times are inconsistent.");
  validateSignerIdentity(payload.signer, "context.signer");
  if (payload.signer.role !== "authority") fail("context.signer", "Context update signer must have authority role.");
  assertJsonValue(payload.payload, "context.payload", 12);
}

/** Canonical signed bytes for a profile-context revision or cancellation. */
export function buildAuthorityContextUpdateSigningBytes(payload: AuthorityContextUpdatePayload): Uint8Array {
  return concat(CONTEXT_DOMAIN, encodeDeterministicCbor(contextPayloadToCbor(payload)));
}

/** Serialize a signed authority-context update. */
export function serializeSignedAuthorityContextUpdate(update: SignedAuthorityContextUpdate): Uint8Array {
  return encodeDeterministicCbor(map([[0, contextPayloadToCbor(update.payload)], [1, signatureToCbor(update.signature)]]));
}

/** Digest of the complete signed authority-context update. */
export function digestSignedAuthorityContextUpdate(update: SignedAuthorityContextUpdate): TicketDigest {
  return createTicketDigest(serializeSignedAuthorityContextUpdate(update), HASH_ALGORITHM_ID.SHA3_512);
}

/** Build canonical trust-bundle CBOR with independently provisioned anchor metadata. */
export function serializeAuthorityTrustBundle(bundle: AuthorityTrustBundle): Uint8Array {
  if (!bundle || bundle.schema !== "MJKTIX-AUTHORITY-TRUST-BUNDLE" || bundle.version !== 1) fail("bundle", "Unsupported authority trust bundle schema/version.");
  parseAuthorityId(bundle.authorityId);
  if (bundle.manifests.length === 0 || bundle.manifests.length > MAX_AUTHORITY_RECORDS ||
      bundle.statusUpdates.length > MAX_AUTHORITY_RECORDS || bundle.contextUpdates.length > MAX_AUTHORITY_RECORDS) {
    fail("bundle", "Trust bundle record counts are outside supported bounds.", MAJIK_TICKET_ERROR.INPUT_LIMIT_EXCEEDED);
  }
  const bytes = encodeDeterministicCbor(map([
    [0, bundle.schema],
    [1, bundle.version],
    [2, bundle.authorityId],
    [3, bundle.manifests.map((entry) => decodeDeterministicCbor(serializeSignedAuthorityManifest(entry)))],
    [4, bundle.statusUpdates.map((entry) => decodeDeterministicCbor(serializeSignedTicketStatusUpdate(entry)))],
    [5, bundle.contextUpdates.map((entry) => decodeDeterministicCbor(serializeSignedAuthorityContextUpdate(entry)))],
  ]));
  if (bytes.byteLength > MAX_AUTHORITY_BUNDLE_BYTES) fail("bundle", "Authority trust bundle exceeds its size limit.", MAJIK_TICKET_ERROR.INPUT_LIMIT_EXCEEDED);
  return concat(TRUST_BUNDLE_DOMAIN, bytes);
}

/** Canonical SHA3-512 bundle digest for distribution/audit identifiers. */
export function digestAuthorityTrustBundle(bundle: AuthorityTrustBundle): TicketDigest {
  return createTicketDigest(serializeAuthorityTrustBundle(bundle), HASH_ALGORITHM_ID.SHA3_512);
}

/** Verify exact origin authorization without accepting wildcard or path-prefix matches. */
export function isAuthorityMetadataOriginAllowed(payload: AuthorityManifestPayload, input: string | URL): boolean {
  let url: URL;
  try { url = input instanceof URL ? input : new URL(input); } catch { return false; }
  if (url.protocol !== "https:" || url.username || url.password) return false;
  return payload.metadataOrigins.includes(url.origin);
}

function compareText(left: string, right: string): number {
  return left < right ? -1 : left > right ? 1 : 0;
}
