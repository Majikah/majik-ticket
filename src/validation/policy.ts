import { resolveSignatureAlgorithms, MajikHash } from "@majikah/majik-signature";
import { MajikTicketValidationError, MAJIK_TICKET_ERROR } from "../errors/errors.js";
import { parseAuthorityKeyId, parseSignerId } from "../identity/ids.js";
import type {
  StaffSignerPolicy,
  TicketHolderPolicy,
  TicketSigningPolicy,
} from "../domain/policy.js";
import { assertNonEmptyString, assertPositiveInteger, isPlainRecord } from "./common.js";

/** Validate the authority/issuer separation and exact algorithm set. */
export function validateTicketSigningPolicy(policy: TicketSigningPolicy): void {
  if (!isPlainRecord(policy)) {
    throw new MajikTicketValidationError("signingPolicy must be an object.", "signingPolicy", MAJIK_TICKET_ERROR.INVALID_POLICY);
  }
  parseSignerId(policy.authoritySignerId);
  parseSignerId(policy.issuerSignerId);
  parseAuthorityKeyId(policy.authorityKeyId);
  parseAuthorityKeyId(policy.issuerKeyId);

  if (policy.authoritySignerId === policy.issuerSignerId) {
    throw new MajikTicketValidationError(
      "Authority and issuer must be distinct signer identities.",
      "signingPolicy",
      MAJIK_TICKET_ERROR.INVALID_POLICY,
    );
  }
  if (policy.authorityKeyId === policy.issuerKeyId) {
    throw new MajikTicketValidationError(
      "Authority and issuer must use distinct key entries.",
      "signingPolicy",
      MAJIK_TICKET_ERROR.INVALID_POLICY,
    );
  }
  if (!Array.isArray(policy.requiredAlgorithms) || policy.requiredAlgorithms.length === 0) {
    throw new MajikTicketValidationError(
      "At least one required signature algorithm must be selected.",
      "signingPolicy.requiredAlgorithms",
      MAJIK_TICKET_ERROR.INVALID_POLICY,
    );
  }
  if (new Set(policy.requiredAlgorithms).size !== policy.requiredAlgorithms.length) {
    throw new MajikTicketValidationError(
      "Required signature algorithms must not contain duplicates.",
      "signingPolicy.requiredAlgorithms",
      MAJIK_TICKET_ERROR.INVALID_POLICY,
    );
  }
  try {
    resolveSignatureAlgorithms(policy.requiredAlgorithms);
  } catch (error) {
    throw new MajikTicketValidationError(
      "The signing policy contains an unsupported or non-signature algorithm.",
      "signingPolicy.requiredAlgorithms",
      MAJIK_TICKET_ERROR.UNSUPPORTED_ALGORITHM,
      error,
    );
  }

  if (!isPlainRecord(policy.roster)) {
    throw new MajikTicketValidationError("A signer-roster reference is required.", "signingPolicy.roster", MAJIK_TICKET_ERROR.INVALID_POLICY);
  }
  assertNonEmptyString(policy.roster.version, "signingPolicy.roster.version", 128);
  if (!(policy.roster.digest instanceof MajikHash)) {
    throw new MajikTicketValidationError(
      "The signer-roster digest must be a MajikHash value.",
      "signingPolicy.roster.digest",
      MAJIK_TICKET_ERROR.INVALID_POLICY,
    );
  }
  validateStaffSignerPolicy(policy.staff, policy.authoritySignerId, policy.issuerSignerId);
}

/** Validate explicit, all-of, and threshold staff-policy forms. */
export function validateStaffSignerPolicy(
  policy: StaffSignerPolicy,
  authoritySignerId?: string,
  issuerSignerId?: string,
): void {
  if (!isPlainRecord(policy) || typeof policy.mode !== "string") {
    throw new MajikTicketValidationError("staff signer policy is malformed.", "signingPolicy.staff", MAJIK_TICKET_ERROR.INVALID_POLICY);
  }

  if (policy.mode === "none") return;

  if (policy.mode === "explicit") {
    if (!Array.isArray(policy.requiredSignerIds) || policy.requiredSignerIds.length === 0) {
      throw new MajikTicketValidationError(
        "Explicit staff policy requires at least one signer.",
        "signingPolicy.staff.requiredSignerIds",
        MAJIK_TICKET_ERROR.INVALID_POLICY,
      );
    }
    const unique = new Set<string>();
    for (const signerId of policy.requiredSignerIds) {
      parseSignerId(signerId);
      if (unique.has(signerId) || signerId === authoritySignerId || signerId === issuerSignerId) {
        throw new MajikTicketValidationError(
          "Staff signer identities must be unique and distinct from authority and issuer.",
          "signingPolicy.staff.requiredSignerIds",
          MAJIK_TICKET_ERROR.INVALID_POLICY,
        );
      }
      unique.add(signerId);
    }
    return;
  }

  if (policy.mode === "all-of" || policy.mode === "threshold") {
    assertNonEmptyString(policy.groupId, "signingPolicy.staff.groupId", 128);
    assertNonEmptyString(policy.rosterVersion, "signingPolicy.staff.rosterVersion", 128);
    if (policy.mode === "threshold") {
      assertPositiveInteger(policy.requiredCount, "signingPolicy.staff.requiredCount");
    }
    return;
  }

  throw new MajikTicketValidationError(
    "Unknown staff signer policy mode.",
    "signingPolicy.staff.mode",
    MAJIK_TICKET_ERROR.INVALID_POLICY,
  );
}

/** Validate bearer/bound holder and acceptance invariants. */
export function validateTicketHolderPolicy(policy: TicketHolderPolicy): void {
  if (!isPlainRecord(policy)) {
    throw new MajikTicketValidationError("holderPolicy must be an object.", "holderPolicy");
  }
  if (policy.mode === "bearer" && policy.acceptance === "none") return;
  if (
    policy.mode === "bound" &&
    (policy.acceptance === "optional" || policy.acceptance === "required")
  ) {
    assertNonEmptyString(policy.holderRef, "holderPolicy.holderRef", 256);
    if (!(policy.publicKeyFingerprint instanceof MajikHash)) {
      throw new MajikTicketValidationError(
        "A bound holder requires a MajikHash public-key fingerprint.",
        "holderPolicy.publicKeyFingerprint",
      );
    }
    return;
  }
  throw new MajikTicketValidationError(
    "Holder policy must be bearer/none or bound/optional|required.",
    "holderPolicy",
    MAJIK_TICKET_ERROR.INVALID_POLICY,
  );
}
