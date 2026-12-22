import { MajikHash } from "@majikah/majik-signature";
import { MAJIK_TICKET_ERROR, MajikTicketValidationError } from "../errors/errors.js";
import { parseAuthorityId, parseIssuerId, parseTicketId } from "../identity/ids.js";
import type {
  FinalizedTicketData,
  TicketDraftSnapshot,
  TicketDocumentData,
  TicketExtension,
} from "../domain/types.js";
import {
  assertCanonicalUtcTimestamp,
  assertJsonValue,
  assertNonEmptyString,
  assertPositiveInteger,
  isPlainRecord,
} from "./common.js";
import { validateTicketHolderPolicy, validateTicketSigningPolicy } from "./policy.js";

/** Application-level limits; these are not normative MJKTIX wire limits. */
export const DEFAULT_TICKET_VALIDATION_LIMITS = Object.freeze({
  maxExtensions: 32,
  maxExtensionNameLength: 128,
  maxExtensionNamespaceLength: 128,
  maxMetadataEntries: 64,
  maxJsonDepth: 12,
  maxTextLength: 4096,
});

export function validateTicketExtension(
  extension: TicketExtension,
  index: number,
): void {
  const field = `extensions[${index}]`;
  if (!isPlainRecord(extension)) throw new MajikTicketValidationError(`${field} must be an object.`, field);
  assertNonEmptyString(extension.namespace, `${field}.namespace`, DEFAULT_TICKET_VALIDATION_LIMITS.maxExtensionNamespaceLength);
  assertNonEmptyString(extension.name, `${field}.name`, DEFAULT_TICKET_VALIDATION_LIMITS.maxExtensionNameLength);
  if (typeof extension.critical !== "boolean") {
    throw new MajikTicketValidationError(`${field}.critical must be a boolean.`, `${field}.critical`);
  }
  assertJsonValue(extension.value, `${field}.value`, DEFAULT_TICKET_VALIDATION_LIMITS.maxJsonDepth);
}

function validateExtensions(extensions: readonly TicketExtension[]): void {
  if (!Array.isArray(extensions) || extensions.length > DEFAULT_TICKET_VALIDATION_LIMITS.maxExtensions) {
    throw new MajikTicketValidationError(
      `extensions must contain at most ${DEFAULT_TICKET_VALIDATION_LIMITS.maxExtensions} entries.`,
      "extensions",
      MAJIK_TICKET_ERROR.INPUT_LIMIT_EXCEEDED,
    );
  }
  const seen = new Set<string>();
  extensions.forEach((extension, index) => {
    validateTicketExtension(extension, index);
    const key = `${extension.namespace}:${extension.name}`;
    if (seen.has(key)) throw new MajikTicketValidationError("Extension namespace/name pairs must be unique.", `extensions[${index}]`);
    seen.add(key);
  });
}

function validateMetadata(metadata: unknown): void {
  if (metadata === undefined) return;
  if (!isPlainRecord(metadata)) throw new MajikTicketValidationError("metadata must be a plain object.", "metadata");
  const keys = Object.keys(metadata);
  if (keys.length > DEFAULT_TICKET_VALIDATION_LIMITS.maxMetadataEntries) {
    throw new MajikTicketValidationError("metadata contains too many entries.", "metadata", MAJIK_TICKET_ERROR.INPUT_LIMIT_EXCEEDED);
  }
  for (const key of keys) {
    assertNonEmptyString(key, "metadata key", DEFAULT_TICKET_VALIDATION_LIMITS.maxTextLength);
    assertJsonValue(metadata[key], `metadata.${key}`, DEFAULT_TICKET_VALIDATION_LIMITS.maxJsonDepth);
  }
}

/** Validate the factory-produced draft snapshot before it can reach an issuer. */
export function validateTicketDraftSnapshot(snapshot: TicketDraftSnapshot): void {
  if (!isPlainRecord(snapshot)) throw new MajikTicketValidationError("Draft snapshot must be an object.");
  parseTicketId(snapshot.ticketId);
  parseAuthorityId(snapshot.authorityId);
  parseIssuerId(snapshot.issuerId);
  assertCanonicalUtcTimestamp(snapshot.createdAt, "createdAt");
  assertPositiveInteger(snapshot.profile.version, "profile.version");
  assertCanonicalUtcTimestamp(snapshot.validity.expiresAt, "validity.expiresAt");
  if (snapshot.validity.notBefore !== undefined) {
    assertCanonicalUtcTimestamp(snapshot.validity.notBefore, "validity.notBefore");
    if (Date.parse(snapshot.validity.notBefore) >= Date.parse(snapshot.validity.expiresAt)) {
      throw new MajikTicketValidationError("notBefore must be earlier than expiresAt.", "validity.notBefore");
    }
  }
  if (Date.parse(snapshot.validity.expiresAt) <= Date.parse(snapshot.createdAt)) {
    throw new MajikTicketValidationError("expiresAt must be later than the draft creation time.", "validity.expiresAt");
  }
  validateUsagePolicy(snapshot.usage);
  validateTicketSigningPolicy(snapshot.signingPolicy);
  validateTicketHolderPolicy(snapshot.holderPolicy);
  validateExtensions(snapshot.extensions);
  validateMetadata(snapshot.metadata);
}

/** Validate the common logical document envelope; wire parsing is a later phase. */
export function validateTicketDocumentData(data: TicketDocumentData): void {
  if (!isPlainRecord(data) || data.format !== "MJKTIX") {
    throw new MajikTicketValidationError("Ticket document format must be MJKTIX.");
  }
  if (!Number.isSafeInteger(data.protocolVersion) || data.protocolVersion <= 0) {
    throw new MajikTicketValidationError("protocolVersion must be a positive safe integer.", "protocolVersion");
  }
  parseTicketId(data.ticketId);
  parseAuthorityId(data.authorityId);
  parseIssuerId(data.issuerId);
  if (!isPlainRecord(data.profile)) throw new MajikTicketValidationError("profile must be an object.", "profile");
  assertPositiveInteger(data.profile.version, "profile.version");
  assertCanonicalUtcTimestamp(data.validity.issuedAt, "validity.issuedAt");
  assertCanonicalUtcTimestamp(data.validity.expiresAt, "validity.expiresAt");
  if (data.validity.notBefore !== undefined) assertCanonicalUtcTimestamp(data.validity.notBefore, "validity.notBefore");
  if (Date.parse(data.validity.expiresAt) <= Date.parse(data.validity.issuedAt)) {
    throw new MajikTicketValidationError("expiresAt must be later than issuedAt.", "validity.expiresAt");
  }
  if (data.validity.notBefore !== undefined && Date.parse(data.validity.notBefore) >= Date.parse(data.validity.expiresAt)) {
    throw new MajikTicketValidationError("notBefore must be earlier than expiresAt.", "validity.notBefore");
  }
  validateUsagePolicy(data.usage);
  validateTicketSigningPolicy(data.signingPolicy);
  validateTicketHolderPolicy(data.holderPolicy);
  validateExtensions(data.extensions);
  validateMetadata(data.metadata);
}

/** Validate the usage union and reject ambiguous or zero allowances. */
export function validateUsagePolicy(value: unknown): void {
  if (!isPlainRecord(value) || typeof value.mode !== "string") {
    throw new MajikTicketValidationError("usage must be a valid usage policy.", "usage");
  }
  if (value.mode === "single" || value.mode === "unlimited") return;
  if (value.mode === "limited") {
    assertPositiveInteger(value.maxRedemptions, "usage.maxRedemptions");
    return;
  }
  throw new MajikTicketValidationError("Unsupported ticket usage mode.", "usage.mode");
}

/** Require the opaque Majik Signature artifacts without interpreting their schema. */
export function validateTicketProofBundle(value: unknown): asserts value is FinalizedTicketData["proofs"] {
  if (!isPlainRecord(value)) {
    throw new MajikTicketValidationError("A finalized ticket requires a proof bundle.", "proofs", MAJIK_TICKET_ERROR.MISSING_REQUIRED_SIGNATURE);
  }
  for (const key of ["signatureEnvelope", "envelopeSeal", "finalizationAttestation"] as const) {
    const artifact = value[key];
    if (
      !isPlainRecord(artifact) ||
      artifact.provider !== "@majikah/majik-signature" ||
      !Number.isSafeInteger(artifact.version) ||
      (artifact.version as number) <= 0 ||
      !("value" in artifact)
    ) {
      throw new MajikTicketValidationError(
        `proofs.${key} must be an opaque Majik Signature artifact.`,
        `proofs.${key}`,
        MAJIK_TICKET_ERROR.MISSING_REQUIRED_SIGNATURE,
      );
    }
  }
  if (!Array.isArray(value.signerProofs)) {
    throw new MajikTicketValidationError("proofs.signerProofs must be an array.", "proofs.signerProofs");
  }
  if (value.signerProofs.length > 64) {
    throw new MajikTicketValidationError("Too many signer proof references.", "proofs.signerProofs", MAJIK_TICKET_ERROR.INPUT_LIMIT_EXCEEDED);
  }
  const roles = new Set<string>();
  for (const proof of value.signerProofs) {
    if (!isPlainRecord(proof) || !Array.isArray(proof.algorithms) || proof.algorithms.length === 0) {
      throw new MajikTicketValidationError("Signer proof reference is malformed.", "proofs.signerProofs");
    }
    assertNonEmptyString(proof.signerId, "proofs.signerProofs.signerId", 256);
    assertNonEmptyString(proof.role, "proofs.signerProofs.role", 32);
    assertNonEmptyString(proof.purpose, "proofs.signerProofs.purpose", 64);
    const roleKey = `${proof.signerId}:${proof.purpose}`;
    if (roles.has(roleKey)) {
      throw new MajikTicketValidationError("Duplicate signer/purpose proof reference.", "proofs.signerProofs");
    }
    roles.add(roleKey);
  }
  if (value.holderAcceptance !== undefined) {
    const artifact = value.holderAcceptance;
    if (!isPlainRecord(artifact) || artifact.provider !== "@majikah/majik-signature") {
      throw new MajikTicketValidationError("holderAcceptance must be an opaque Majik Signature artifact.", "proofs.holderAcceptance");
    }
  }
}
