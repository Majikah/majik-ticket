import { assertTicketDigest } from "../identity/digests.js";
import { MAJIK_TICKET_ERROR, MajikTicketValidationError } from "../errors/errors.js";
import {
  parseAuthorityId,
  parseAuthorityKeyId,
  parseIssuerId,
  parseMajikKeyFingerprint,
  parseSignerId,
  parseTicketId,
} from "../identity/ids.js";
import type {
  AuthorityContextReference,
  FinalizedTicketData,
  TicketDraftSnapshot,
  TicketDocumentData,
  TicketExtension,
  TicketMetadata,
  TicketSupersessionReference,
  TicketTransferPolicy,
} from "../domain/types.js";
import type { TicketProfileId } from "../domain/profiles.js";
import type { TicketHolderPolicy, TicketSigningPolicy } from "../domain/policy.js";
import {
  assertCanonicalUtcTimestamp,
  assertJsonValue,
  assertNonEmptyString,
  assertPositiveInteger,
  isPlainRecord,
} from "./common.js";
import { validateTicketHolderPolicy, validateTicketSigningPolicy } from "./policy.js";
import {
  createDefaultTicketProfileRegistry,
  type TicketProfileRegistry,
} from "../profiles/registry.js";

/** Application-level limits; these are not normative MJKTIX wire limits. */
export const DEFAULT_TICKET_VALIDATION_LIMITS = Object.freeze({
  maxExtensions: 64,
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
  if (!isPlainRecord(extension)) {
    throw new MajikTicketValidationError(`${field} must be an object.`, field);
  }
  assertNonEmptyString(
    extension.namespace,
    `${field}.namespace`,
    DEFAULT_TICKET_VALIDATION_LIMITS.maxExtensionNamespaceLength,
  );
  assertNonEmptyString(
    extension.name,
    `${field}.name`,
    DEFAULT_TICKET_VALIDATION_LIMITS.maxExtensionNameLength,
  );
  if (typeof extension.critical !== "boolean") {
    throw new MajikTicketValidationError(
      `${field}.critical must be a boolean.`,
      `${field}.critical`,
    );
  }
  assertJsonValue(
    extension.value,
    `${field}.value`,
    DEFAULT_TICKET_VALIDATION_LIMITS.maxJsonDepth,
  );
}

function validateExtensions(extensions: readonly TicketExtension[]): void {
  if (
    !Array.isArray(extensions) ||
    extensions.length > DEFAULT_TICKET_VALIDATION_LIMITS.maxExtensions
  ) {
    throw new MajikTicketValidationError(
      `extensions must contain at most ${DEFAULT_TICKET_VALIDATION_LIMITS.maxExtensions} entries.`,
      "extensions",
      MAJIK_TICKET_ERROR.INPUT_LIMIT_EXCEEDED,
    );
  }
  const seen = new Set<string>();
  for (let index = 0; index < extensions.length; index++) {
    if (!Object.prototype.hasOwnProperty.call(extensions, index)) {
      throw new MajikTicketValidationError("extensions must be a dense array.", "extensions");
    }
    const extension = extensions[index];
    validateTicketExtension(extension, index);
    const key = `${extension.namespace}:${extension.name}`;
    if (seen.has(key)) {
      throw new MajikTicketValidationError(
        "Extension namespace/name pairs must be unique.",
        `extensions[${index}]`,
      );
    }
    seen.add(key);
  }
}

function validateMetadata(metadata: unknown): void {
  if (metadata === undefined) return;
  if (!isPlainRecord(metadata)) {
    throw new MajikTicketValidationError("metadata must be a plain object.", "metadata");
  }
  const keys = Object.keys(metadata);
  if (keys.length > DEFAULT_TICKET_VALIDATION_LIMITS.maxMetadataEntries) {
    throw new MajikTicketValidationError(
      "metadata contains too many entries.",
      "metadata",
      MAJIK_TICKET_ERROR.INPUT_LIMIT_EXCEEDED,
    );
  }
  for (const key of keys) {
    assertNonEmptyString(key, "metadata key", DEFAULT_TICKET_VALIDATION_LIMITS.maxTextLength);
    assertJsonValue(metadata[key], `metadata.${key}`, DEFAULT_TICKET_VALIDATION_LIMITS.maxJsonDepth);
  }
}

/** Validate the profile-independent transfer policy. */
export function validateTicketTransferPolicy(policy: TicketTransferPolicy): void {
  if (!isPlainRecord(policy) || typeof policy.mode !== "string") {
    throw new MajikTicketValidationError("transferPolicy must be an object.", "transferPolicy");
  }
  if (policy.mode === "non-transferable") return;
  if (policy.mode === "transferable") {
    if (typeof policy.requiresHolderAcceptance !== "boolean") {
      throw new MajikTicketValidationError(
        "transferPolicy.requiresHolderAcceptance must be a boolean.",
        "transferPolicy.requiresHolderAcceptance",
      );
    }
    if (policy.maxTransfers !== undefined) {
      assertPositiveInteger(policy.maxTransfers, "transferPolicy.maxTransfers");
    }
    return;
  }
  throw new MajikTicketValidationError(
    "Unsupported ticket transfer mode.",
    "transferPolicy.mode",
    MAJIK_TICKET_ERROR.INVALID_POLICY,
  );
}

/** Validate a generic authority-context reference without interpreting its payload. */
export function validateAuthorityContextReference(
  reference: AuthorityContextReference,
  authorityId: string,
  profileId: string,
): void {
  if (!isPlainRecord(reference)) {
    throw new MajikTicketValidationError("authorityContext must be an object.", "authorityContext");
  }
  if (reference.authorityId !== authorityId) {
    throw new MajikTicketValidationError(
      "authorityContext must belong to the ticket authority.",
      "authorityContext.authorityId",
    );
  }
  if (!isPlainRecord(reference.profile) || reference.profile.id !== profileId) {
    throw new MajikTicketValidationError(
      "authorityContext must reference the ticket profile.",
      "authorityContext.profile",
    );
  }
  assertPositiveInteger(reference.profile.version, "authorityContext.profile.version");
  assertPositiveInteger(reference.revision, "authorityContext.revision");
  if (reference.digest !== undefined) {
    assertTicketDigest(reference.digest, "authorityContext.digest");
  }
}

/** Validate a replacement's predecessor reference. */
export function validateTicketSupersession(
  reference: TicketSupersessionReference,
  currentTicketId: string,
): void {
  if (!isPlainRecord(reference)) {
    throw new MajikTicketValidationError("supersedes must be an object.", "supersedes");
  }
  parseTicketId(reference.ticketId);
  if (reference.ticketId === currentTicketId) {
    throw new MajikTicketValidationError(
      "A ticket cannot supersede itself.",
      "supersedes.ticketId",
    );
  }
  assertTicketDigest(reference.documentDigest, "supersedes.documentDigest");
  if (reference.reason !== undefined) {
    assertNonEmptyString(reference.reason, "supersedes.reason", 512);
  }
}

/** Validate the factory-produced draft snapshot before it can reach an issuer. */
export function validateTicketDraftSnapshot<
  P extends TicketProfileId,
  TMetadata extends TicketMetadata,
>(
  snapshot: TicketDraftSnapshot<P, TMetadata>,
  profiles: TicketProfileRegistry = createDefaultTicketProfileRegistry(),
): void {
  if (!isPlainRecord(snapshot)) {
    throw new MajikTicketValidationError("Draft snapshot must be an object.");
  }
  parseTicketId(snapshot.ticketId);
  parseAuthorityId(snapshot.authorityId);
  parseIssuerId(snapshot.issuerId);
  if (!isPlainRecord(snapshot.profile)) {
    throw new MajikTicketValidationError("profile must be an object.", "profile");
  }
  assertPositiveInteger(snapshot.profile.version, "profile.version");
  profiles.validate(snapshot.profile, snapshot.profileData);

  assertCanonicalUtcTimestamp(snapshot.createdAt, "createdAt");
  if (!isPlainRecord(snapshot.validity)) {
    throw new MajikTicketValidationError("validity must be an object.", "validity");
  }
  assertCanonicalUtcTimestamp(snapshot.validity.expiresAt, "validity.expiresAt");
  if (snapshot.validity.notBefore !== undefined) {
    assertCanonicalUtcTimestamp(snapshot.validity.notBefore, "validity.notBefore");
    if (Date.parse(snapshot.validity.notBefore) >= Date.parse(snapshot.validity.expiresAt)) {
      throw new MajikTicketValidationError(
        "notBefore must be earlier than expiresAt.",
        "validity.notBefore",
      );
    }
  }
  if (Date.parse(snapshot.validity.expiresAt) <= Date.parse(snapshot.createdAt)) {
    throw new MajikTicketValidationError(
      "expiresAt must be later than the draft creation time.",
      "validity.expiresAt",
    );
  }

  validateUsagePolicy(snapshot.usage);
  validateTicketSigningPolicy(snapshot.signingPolicy);
  validateTicketHolderPolicy(snapshot.holderPolicy);
  validateTicketTransferPolicy(snapshot.transferPolicy);
  validateExtensions(snapshot.extensions);
  validateMetadata(snapshot.metadata);
  if (snapshot.authorityContext !== undefined) {
    validateAuthorityContextReference(
      snapshot.authorityContext,
      snapshot.authorityId,
      snapshot.profile.id,
    );
  }
  if (snapshot.supersedes !== undefined) {
    validateTicketSupersession(snapshot.supersedes, snapshot.ticketId);
  }
}

/** Validate the common logical document envelope; wire parsing is a later phase. */
export function validateTicketDocumentData<
  P extends TicketProfileId,
  TMetadata extends TicketMetadata,
>(
  data: TicketDocumentData<P, TMetadata>,
  profiles: TicketProfileRegistry = createDefaultTicketProfileRegistry(),
  requireProofs = false,
): void {
  if (!isPlainRecord(data) || data.format !== "MJKTIX") {
    throw new MajikTicketValidationError("Ticket document format must be MJKTIX.");
  }
  if (!Number.isSafeInteger(data.protocolVersion) || data.protocolVersion <= 0) {
    throw new MajikTicketValidationError(
      "protocolVersion must be a positive safe integer.",
      "protocolVersion",
    );
  }
  parseTicketId(data.ticketId);
  parseAuthorityId(data.authorityId);
  parseIssuerId(data.issuerId);

  if (!isPlainRecord(data.profile)) {
    throw new MajikTicketValidationError("profile must be an object.", "profile");
  }
  assertPositiveInteger(data.profile.version, "profile.version");
  profiles.validate(data.profile, data.profileData);

  if (!isPlainRecord(data.validity)) {
    throw new MajikTicketValidationError("validity must be an object.", "validity");
  }
  assertCanonicalUtcTimestamp(data.validity.issuedAt, "validity.issuedAt");
  assertCanonicalUtcTimestamp(data.validity.expiresAt, "validity.expiresAt");
  if (data.validity.notBefore !== undefined) {
    assertCanonicalUtcTimestamp(data.validity.notBefore, "validity.notBefore");
  }
  if (Date.parse(data.validity.expiresAt) <= Date.parse(data.validity.issuedAt)) {
    throw new MajikTicketValidationError(
      "expiresAt must be later than issuedAt.",
      "validity.expiresAt",
    );
  }
  if (
    data.validity.notBefore !== undefined &&
    Date.parse(data.validity.notBefore) >= Date.parse(data.validity.expiresAt)
  ) {
    throw new MajikTicketValidationError(
      "notBefore must be earlier than expiresAt.",
      "validity.notBefore",
    );
  }

  validateUsagePolicy(data.usage);
  validateTicketSigningPolicy(data.signingPolicy);
  validateTicketHolderPolicy(data.holderPolicy);
  validateTicketTransferPolicy(data.transferPolicy);
  validateExtensions(data.extensions);
  validateMetadata(data.metadata);

  if (data.authorityContext !== undefined) {
    validateAuthorityContextReference(
      data.authorityContext,
      data.authorityId,
      data.profile.id,
    );
  }
  if (data.supersedes !== undefined) {
    validateTicketSupersession(data.supersedes, data.ticketId);
  }
  if (requireProofs && data.proofs === undefined) {
    throw new MajikTicketValidationError(
      "A finalized ticket requires a proof bundle.",
      "proofs",
      MAJIK_TICKET_ERROR.MISSING_REQUIRED_SIGNATURE,
    );
  }
  if (data.proofs !== undefined) {
    validateTicketProofBundle(data.proofs, data.signingPolicy, data.holderPolicy);
  }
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
  throw new MajikTicketValidationError(
    "Unsupported ticket usage mode.",
    "usage.mode",
    MAJIK_TICKET_ERROR.INVALID_POLICY,
  );
}

function validateOpaqueArtifact(value: unknown, field: string): void {
  if (
    !isPlainRecord(value) ||
    value.provider !== "@majikah/majik-signature" ||
    value.version !== 2 ||
    !Object.prototype.hasOwnProperty.call(value, "value")
  ) {
    throw new MajikTicketValidationError(
      `${field} must be an opaque Majik Signature V2 artifact.`,
      field,
      MAJIK_TICKET_ERROR.MISSING_REQUIRED_SIGNATURE,
    );
  }
}

/**
 * Validate the structural V2 proof bundle and all ticket-to-key identity
 * bindings. This does not perform cryptographic signature verification.
 */
export function validateTicketProofBundle(
  value: unknown,
  policy: TicketSigningPolicy,
  holderPolicy: TicketHolderPolicy,
): asserts value is FinalizedTicketData["proofs"] {
  if (!isPlainRecord(value)) {
    throw new MajikTicketValidationError(
      "A finalized ticket requires a proof bundle.",
      "proofs",
      MAJIK_TICKET_ERROR.MISSING_REQUIRED_SIGNATURE,
    );
  }

  const expectedAlgorithms = [...policy.requiredAlgorithms].sort();
  validateOpaqueArtifact(value.signatureEnvelope, "proofs.signatureEnvelope");
  validateOpaqueArtifact(value.envelopeSeal, "proofs.envelopeSeal");
  validateOpaqueArtifact(value.finalizationAttestation, "proofs.finalizationAttestation");

  const attestationSigner = value.finalizationAttestationSigner;
  if (
    !isPlainRecord(attestationSigner) ||
    attestationSigner.signerId !== policy.authoritySignerId ||
    attestationSigner.keyId !== policy.authorityKeyId ||
    !Array.isArray(attestationSigner.algorithms)
  ) {
    throw new MajikTicketValidationError(
      "The finalization attestation must be bound to the mandatory authority signer and key.",
      "proofs.finalizationAttestationSigner",
      MAJIK_TICKET_ERROR.INVALID_FINALIZATION_ATTESTATION,
    );
  }

  const attestationFingerprint = parseMajikKeyFingerprint(
    attestationSigner.keyFingerprint,
    "proofs.finalizationAttestationSigner.keyFingerprint",
  );
  const attestationAlgorithms: string[] = [];
  for (const algorithm of attestationSigner.algorithms) {
    assertNonEmptyString(algorithm, "proofs.finalizationAttestationSigner.algorithms", 128);
    attestationAlgorithms.push(algorithm);
  }
  if (
    attestationAlgorithms.length !== expectedAlgorithms.length ||
    new Set(attestationAlgorithms).size !== attestationAlgorithms.length ||
    [...attestationAlgorithms].sort().some(
      (algorithm, index) => algorithm !== expectedAlgorithms[index],
    )
  ) {
    throw new MajikTicketValidationError(
      "The finalization attestation must use the exact required algorithm set.",
      "proofs.finalizationAttestationSigner.algorithms",
      MAJIK_TICKET_ERROR.ALGORITHM_POLICY_MISMATCH,
    );
  }

  if (!Array.isArray(value.signerProofs) || value.signerProofs.length > 128) {
    throw new MajikTicketValidationError(
      "proofs.signerProofs must be an array of at most 128 entries.",
      "proofs.signerProofs",
      MAJIK_TICKET_ERROR.INPUT_LIMIT_EXCEEDED,
    );
  }

  const signerIds = new Set<string>();
  const keyIds = new Set<string>();
  const keyFingerprints = new Set<string>();
  const staffSignerIds = new Set<string>();
  let authorityFingerprint: string | undefined;
  let authorityFound = false;
  let issuerFound = false;
  let holderFound = false;

  for (let index = 0; index < value.signerProofs.length; index += 1) {
    if (!Object.prototype.hasOwnProperty.call(value.signerProofs, index)) {
      throw new MajikTicketValidationError(
        "proofs.signerProofs must be a dense array.",
        "proofs.signerProofs",
      );
    }

    const proof: unknown = value.signerProofs[index];
    if (!isPlainRecord(proof) || !Array.isArray(proof.algorithms) || proof.algorithms.length === 0 || proof.algorithms.length > 8) {
      throw new MajikTicketValidationError(
        "Signer proof reference is malformed or exceeds the per-signer algorithm limit.",
        `proofs.signerProofs[${index}]`,
      );
    }

    const signerId = parseSignerId(proof.signerId);
    const keyId = parseAuthorityKeyId(proof.keyId);
    const fingerprint = parseMajikKeyFingerprint(
      proof.keyFingerprint,
      `proofs.signerProofs[${index}].keyFingerprint`,
    );
    assertNonEmptyString(proof.role, `proofs.signerProofs[${index}].role`, 32);
    assertNonEmptyString(proof.purpose, `proofs.signerProofs[${index}].purpose`, 64);

    if (signerIds.has(signerId)) {
      throw new MajikTicketValidationError(
        "A signer identity cannot be counted more than once in a proof bundle.",
        "proofs.signerProofs",
        MAJIK_TICKET_ERROR.SIGNER_POLICY_NOT_SATISFIED,
      );
    }
    if (keyIds.has(keyId) || keyFingerprints.has(fingerprint)) {
      throw new MajikTicketValidationError(
        "One authority key entry or MajikKey fingerprint cannot satisfy multiple signer roles.",
        "proofs.signerProofs",
        MAJIK_TICKET_ERROR.SIGNER_POLICY_NOT_SATISFIED,
      );
    }
    signerIds.add(signerId);
    keyIds.add(keyId);
    keyFingerprints.add(fingerprint);

    const expectedPurpose: Readonly<Record<string, string>> = {
      authority: "ticket-authority",
      issuer: "ticket-issuer",
      staff: "staff-cosign",
      holder: "holder-acceptance",
    };
    if (expectedPurpose[proof.role] !== proof.purpose) {
      throw new MajikTicketValidationError(
        "Signer role and signature purpose do not match.",
        `proofs.signerProofs[${index}]`,
        MAJIK_TICKET_ERROR.SIGNER_POLICY_NOT_SATISFIED,
      );
    }

    const actualAlgorithms: string[] = [];
    for (const algorithm of proof.algorithms) {
      assertNonEmptyString(algorithm, `proofs.signerProofs[${index}].algorithms`, 128);
      actualAlgorithms.push(algorithm);
    }
    const sortedAlgorithms = [...actualAlgorithms].sort();
    if (
      new Set(actualAlgorithms).size !== actualAlgorithms.length ||
      sortedAlgorithms.length !== expectedAlgorithms.length ||
      sortedAlgorithms.some((algorithm, algorithmIndex) => algorithm !== expectedAlgorithms[algorithmIndex])
    ) {
      throw new MajikTicketValidationError(
        "Every required signer must satisfy the exact authority-selected algorithm set.",
        `proofs.signerProofs[${index}].algorithms`,
        MAJIK_TICKET_ERROR.ALGORITHM_POLICY_MISMATCH,
      );
    }

    switch (proof.role) {
      case "authority":
        if (
          authorityFound ||
          signerId !== policy.authoritySignerId ||
          keyId !== policy.authorityKeyId
        ) {
          throw new MajikTicketValidationError(
            "The authority proof does not match the mandatory authority signer and key.",
            `proofs.signerProofs[${index}]`,
            MAJIK_TICKET_ERROR.MISSING_REQUIRED_SIGNATURE,
          );
        }
        authorityFingerprint = fingerprint;
        authorityFound = true;
        break;
      case "issuer":
        if (
          issuerFound ||
          signerId !== policy.issuerSignerId ||
          keyId !== policy.issuerKeyId
        ) {
          throw new MajikTicketValidationError(
            "The issuer proof does not match the distinct mandatory issuer signer and key.",
            `proofs.signerProofs[${index}]`,
            MAJIK_TICKET_ERROR.MISSING_REQUIRED_SIGNATURE,
          );
        }
        issuerFound = true;
        break;
      case "staff":
        staffSignerIds.add(signerId);
        break;
      case "holder":
        holderFound = true;
        if (
          holderPolicy.mode !== "bound" ||
          fingerprint !== holderPolicy.publicKeyFingerprint
        ) {
          throw new MajikTicketValidationError(
            "The holder proof fingerprint must match the bound holder policy.",
            `proofs.signerProofs[${index}].keyFingerprint`,
            MAJIK_TICKET_ERROR.SIGNER_POLICY_NOT_SATISFIED,
          );
        }
        break;
      default:
        throw new MajikTicketValidationError(
          "Unsupported signer role.",
          `proofs.signerProofs[${index}].role`,
          MAJIK_TICKET_ERROR.SIGNER_POLICY_NOT_SATISFIED,
        );
    }
  }

  if (!authorityFound || !issuerFound) {
    throw new MajikTicketValidationError(
      "Finalized tickets require distinct authority and issuer proof references.",
      "proofs.signerProofs",
      MAJIK_TICKET_ERROR.MISSING_REQUIRED_SIGNATURE,
    );
  }
  if (attestationFingerprint !== authorityFingerprint) {
    throw new MajikTicketValidationError(
      "The finalization attestation fingerprint must match the authority-role proof.",
      "proofs.finalizationAttestationSigner.keyFingerprint",
      MAJIK_TICKET_ERROR.INVALID_FINALIZATION_ATTESTATION,
    );
  }

  if (policy.staff.mode === "none" && staffSignerIds.size > 0) {
    throw new MajikTicketValidationError(
      "The ticket policy does not permit staff co-signers.",
      "proofs.signerProofs",
      MAJIK_TICKET_ERROR.SIGNER_POLICY_NOT_SATISFIED,
    );
  } else if (policy.staff.mode === "explicit") {
    const requiredStaffSignerIds = new Set(policy.staff.requiredSignerIds);
    if (
      staffSignerIds.size !== requiredStaffSignerIds.size ||
      [...requiredStaffSignerIds].some((signerId) => !staffSignerIds.has(signerId))
    ) {
      throw new MajikTicketValidationError(
        "The proof bundle must contain exactly the explicitly required staff signers.",
        "proofs.signerProofs",
        MAJIK_TICKET_ERROR.SIGNER_POLICY_NOT_SATISFIED,
      );
    }
  } else if (policy.staff.mode === "threshold" && staffSignerIds.size < policy.staff.requiredCount) {
    throw new MajikTicketValidationError(
      "The proof bundle does not satisfy the required staff-signature threshold.",
      "proofs.signerProofs",
      MAJIK_TICKET_ERROR.SIGNER_POLICY_NOT_SATISFIED,
    );
  } else if (policy.staff.mode === "all-of" && staffSignerIds.size === 0) {
    throw new MajikTicketValidationError(
      "An all-of staff policy requires staff signer proof references.",
      "proofs.signerProofs",
      MAJIK_TICKET_ERROR.SIGNER_POLICY_NOT_SATISFIED,
    );
  }

  if (holderPolicy.mode === "bound" && holderPolicy.acceptance === "required" && !holderFound) {
    throw new MajikTicketValidationError(
      "The holder acceptance proof is required by policy.",
      "proofs.holderAcceptance",
      MAJIK_TICKET_ERROR.MISSING_REQUIRED_SIGNATURE,
    );
  }
  if (holderFound) {
    validateOpaqueArtifact(value.holderAcceptance, "proofs.holderAcceptance");
  } else if (value.holderAcceptance !== undefined) {
    throw new MajikTicketValidationError(
      "A holder-acceptance artifact cannot be present without a holder proof reference.",
      "proofs.holderAcceptance",
      MAJIK_TICKET_ERROR.INVALID_POLICY,
    );
  }
  if (holderPolicy.mode === "bearer" && (holderFound || value.holderAcceptance !== undefined)) {
    throw new MajikTicketValidationError(
      "Bearer tickets cannot contain holder-acceptance proofs.",
      "proofs.holderAcceptance",
      MAJIK_TICKET_ERROR.INVALID_POLICY,
    );
  }
}
