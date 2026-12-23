import {
  HASH_ALGORITHM_ID,
  MajikSignatureEnvelopeV2,
  MajikSignatureRecordV2,
  base64ToBytes,
  bytesToBase64,
  resolveSignatureAlgorithms,
} from "@majikah/majik-signature";
import type { ExpectedSignerV2 } from "@majikah/majik-signature";
import type { KeyId } from "@majikah/majik-key";
import type {
  AuthorityContextFreshness,
  FailedTicketVerificationResult,
  IndeterminateTicketVerificationResult,
  TicketVerificationResult,
  ValidTicketVerificationResult,
} from "../domain/results.js";
import type { TicketSignerRole, TicketSignaturePurpose } from "../domain/policy.js";
import type {
  TicketSignerIdentity,
  TicketDocumentData,
  TicketAuthorityIdentity,
} from "../domain/types.js";
import type {
  TicketProofBundle,
  TicketSignerProofReference,
} from "../domain/proofs.js";
import { TICKET_ISSUANCE_SCOPE } from "../domain/authority-records.js";
import type { MajikTicketDocument } from "../domain/ticket-document.js";
import {
  MAJIK_TICKET_ERROR,
  MajikTicketError,
  MajikTicketValidationError,
  OperationNotImplementedError,
} from "../errors/errors.js";
import type { MajikTicketErrorCode } from "../errors/errors.js";
import type { TicketId, VerifierId, SignerId } from "../identity/ids.js";
import type { AuthorityKeyFingerprint } from "../identity/digests.js";
import { createTicketDigest } from "../identity/digests.js";
import type { ClockProvider } from "../ports/clock.js";
import { SystemClockProvider } from "../ports/clock.js";
import type { TrustResolver } from "../ports/trust.js";
import type { AuthoritySignerRosterResolver, AuthoritySignerRosterSnapshot } from "../ports/authority-manifest.js";
import { createAuthoritySignerRosterDigest } from "../ports/authority-manifest.js";
import type { AuthorityContextResolver, AuthorityContextSnapshot } from "../ports/authority-context.js";
import type { TicketStatusResolver } from "../ports/ticket-status.js";
import type { TicketEligibilityEvaluator } from "../ports/eligibility.js";
import type { HolderSignerResolver } from "../ports/holder-signer.js";
import type { TicketProfileRegistry } from "../profiles/registry.js";
import { createDefaultTicketProfileRegistry } from "../profiles/registry.js";
import { buildCanonicalTicketPayloadBytes, validateMajikTicketV1ProofBundle } from "../protocol/v1/wire.js";
import { majikTicketSignatureContentType } from "../domain/signature-content-type.js";
import { assertCanonicalUtcTimestamp } from "../validation/common.js";
import { createTicketSignatureTranscript } from "./issuance-snapshot.js";
import { buildFinalizationAttestationBytes } from "./finalization-attestation.js";

/** Caller-supplied context for a single verification attempt. */
export interface TicketVerificationContext {
  /** Application context such as a gate, venue, route, resource, or queue. */
  readonly profileContext?: unknown;
  /** Public fingerprint of the authenticated presenter, required for bound-holder tickets. */
  readonly holderPublicKeyFingerprint?: AuthorityKeyFingerprint;
  readonly verifierId?: string;
}

/** Consumer-side verification service; adapters must be backed by local data for offline use. */
export interface TicketVerifierPort {
  /** Verify signatures and all required trust, status, validity, and eligibility inputs. */
  verify(
    ticket: MajikTicketDocument,
    context?: TicketVerificationContext,
  ): Promise<TicketVerificationResult>;
}

/** Dependencies for the concrete offline-capable verification implementation. */
export interface MajikTicketVerificationServiceOptions {
  readonly trustResolver: TrustResolver;
  readonly rosterResolver: AuthoritySignerRosterResolver;
  readonly statusResolver: TicketStatusResolver;
  /** Resolves the presenting holder's trusted public key, separate from authority roster trust. */
  readonly holderSignerResolver?: HolderSignerResolver;
  readonly authorityContextResolver?: AuthorityContextResolver;
  readonly eligibilityEvaluator?: TicketEligibilityEvaluator;
  readonly clock?: ClockProvider;
  readonly profiles?: TicketProfileRegistry;
  /** Allowed clock difference; default 0 and hard maximum five minutes. */
  readonly clockSkewToleranceMs?: number;
}

/** Maximum accepted clock-skew tolerance. Larger values weaken expiry guarantees. */
export const MAX_TICKET_CLOCK_SKEW_TOLERANCE_MS = 5 * 60 * 1000;

const PURPOSE_BY_ROLE: Readonly<Record<TicketSignerRole, Exclude<TicketSignaturePurpose, "finalization-attestation">>> = Object.freeze({
  authority: "ticket-authority",
  issuer: "ticket-issuer",
  staff: "staff-cosign",
  holder: "holder-acceptance",
});

/** Internal control-flow exception carrying the verifier's already-classified result. */
class VerificationAbort extends Error {
  readonly result: TicketVerificationResult;
  /** Preserve a typed result while unwinding internal verification checks. */
  constructor(result: TicketVerificationResult) {
    super("Ticket verification stopped with a typed result.");
    this.result = result;
  }
}

interface ResolvedVerificationSigner {
  readonly identity: TicketSignerIdentity;
  readonly expected: ExpectedSignerV2;
}

function stop(result: TicketVerificationResult): never {
  throw new VerificationAbort(result);
}

function compareUtf8(left: string, right: string): number {
  const encoder = new TextEncoder();
  const a = encoder.encode(left);
  const b = encoder.encode(right);
  const length = Math.min(a.length, b.length);
  for (let index = 0; index < length; index += 1) {
    if (a[index] !== b[index]) return a[index]! - b[index]!;
  }
  return a.length - b.length;
}

function sameStringSet(left: readonly string[], right: readonly string[]): boolean {
  const a = [...left].sort(compareUtf8);
  const b = [...right].sort(compareUtf8);
  return a.length === b.length && a.every((value, index) => value === b[index]);
}

function sameSignerIdentity(left: TicketSignerIdentity, right: TicketSignerIdentity): boolean {
  if (
    left.signerId !== right.signerId ||
    left.role !== right.role ||
    left.keyId !== right.keyId ||
    left.publicKeyFingerprint !== right.publicKeyFingerprint ||
    left.principalId !== right.principalId ||
    left.notBefore !== right.notBefore ||
    left.expiresAt !== right.expiresAt ||
    !sameStringSet(left.algorithmCapabilities, right.algorithmCapabilities) ||
    !sameStringSet(left.scopes ?? [], right.scopes ?? [])
  ) return false;

  const a = [...left.verificationKeys].sort((x, y) => compareUtf8(x.id, y.id));
  const b = [...right.verificationKeys].sort((x, y) => compareUtf8(x.id, y.id));
  return a.length === b.length && a.every((entry, index) =>
    entry.id === b[index]?.id && entry.publicKey === b[index]?.publicKey,
  );
}

function sameAlgorithms(left: readonly string[], right: readonly string[]): boolean {
  return sameStringSet(left, right);
}

function failed(
  ticketId: TicketId,
  verifiedAt: string,
  status: FailedTicketVerificationResult["status"],
  reasonCode: MajikTicketErrorCode,
  message: string,
): FailedTicketVerificationResult {
  return Object.freeze({
    status,
    eligible: false,
    ticketId,
    verifiedAt,
    reasonCode,
    message,
  });
}

function indeterminate(
  ticketId: TicketId,
  verifiedAt: string,
  reasonCode: MajikTicketErrorCode,
  message: string,
  contextFreshness: AuthorityContextFreshness,
): IndeterminateTicketVerificationResult {
  return Object.freeze({
    status: "indeterminate",
    eligible: false,
    ticketId,
    verifiedAt,
    reasonCode,
    message,
    contextFreshness,
  });
}

function toEnvelope(value: unknown): MajikSignatureEnvelopeV2 {
  if (value instanceof MajikSignatureEnvelopeV2) return value;
  if (value instanceof Uint8Array) return MajikSignatureEnvelopeV2.fromCBOR(value);
  throw new TypeError("The signature-envelope artifact is not a Majik Signature V2 envelope or CBOR byte string.");
}

function toSignatureRecord(value: unknown): MajikSignatureRecordV2 {
  if (value instanceof MajikSignatureRecordV2) return value;
  if (value instanceof Uint8Array) return MajikSignatureRecordV2.fromCBOR(value);
  throw new TypeError("The signature artifact is not a Majik Signature V2 record or CBOR byte string.");
}

function validateAlgorithmPolicy(algorithms: readonly KeyId[]): readonly KeyId[] {
  if (!Array.isArray(algorithms) || algorithms.length === 0 || algorithms.length > 8) {
    throw new MajikTicketValidationError(
      "The frozen ticket algorithm policy must contain between one and eight algorithms.",
      "signingPolicy.requiredAlgorithms",
      MAJIK_TICKET_ERROR.ALGORITHM_POLICY_MISMATCH,
    );
  }
  if (new Set(algorithms).size !== algorithms.length) {
    throw new MajikTicketValidationError(
      "The frozen ticket algorithm policy cannot contain duplicates.",
      "signingPolicy.requiredAlgorithms",
      MAJIK_TICKET_ERROR.ALGORITHM_POLICY_MISMATCH,
    );
  }
  try {
    resolveSignatureAlgorithms(algorithms);
  } catch (cause) {
    throw new MajikTicketValidationError(
      "The ticket requires an unsupported signature algorithm.",
      "signingPolicy.requiredAlgorithms",
      MAJIK_TICKET_ERROR.UNSUPPORTED_ALGORITHM,
      cause,
    );
  }
  return Object.freeze([...algorithms].sort(compareUtf8));
}

/** Build the exact Majik Signature expected-key set from a trusted signer descriptor. */
function expectedSigner(
  identity: TicketSignerIdentity,
  requiredAlgorithms: readonly KeyId[],
): ExpectedSignerV2 {
  if (
    !Array.isArray(identity.algorithmCapabilities) ||
    !Array.isArray(identity.verificationKeys) ||
    identity.verificationKeys.length !== identity.algorithmCapabilities.length
  ) {
    throw new MajikTicketValidationError(
      "Trusted signer descriptor has an incomplete algorithm/key set.",
      "trust.signer.verificationKeys",
      MAJIK_TICKET_ERROR.ALGORITHM_POLICY_MISMATCH,
    );
  }
  const capabilities = new Set(identity.algorithmCapabilities);
  if (capabilities.size !== identity.algorithmCapabilities.length ||
      requiredAlgorithms.some((algorithm) => !capabilities.has(algorithm))) {
    throw new MajikTicketValidationError(
      "Trusted signer descriptor does not support the exact ticket-required algorithm set.",
      "trust.signer.algorithmCapabilities",
      MAJIK_TICKET_ERROR.ALGORITHM_POLICY_MISMATCH,
    );
  }

  const keyById = new Map<string, string>();
  for (const entry of identity.verificationKeys) {
    if (
      !entry ||
      typeof entry.id !== "string" ||
      typeof entry.publicKey !== "string" ||
      entry.publicKey.length === 0 ||
      keyById.has(entry.id) ||
      !capabilities.has(entry.id as KeyId)
    ) {
      throw new MajikTicketValidationError(
        "Trusted signer verification keys must be unique and match advertised capabilities.",
        "trust.signer.verificationKeys",
        MAJIK_TICKET_ERROR.INVALID_IDENTIFIER,
      );
    }
    try {
      if (bytesToBase64(base64ToBytes(entry.publicKey)) !== entry.publicKey) {
        throw new TypeError("Public key is not canonical Base64.");
      }
    } catch (cause) {
      throw new MajikTicketValidationError(
        "Trusted signer public keys must use canonical Base64.",
        "trust.signer.verificationKeys",
        MAJIK_TICKET_ERROR.INVALID_IDENTIFIER,
        cause,
      );
    }
    keyById.set(entry.id, entry.publicKey);
  }

  const keys = [...requiredAlgorithms].sort(compareUtf8).map((id) => {
    const publicKey = keyById.get(id);
    if (!publicKey) {
      throw new MajikTicketValidationError(
        "Trusted signer is missing a public key for a required algorithm.",
        "trust.signer.verificationKeys",
        MAJIK_TICKET_ERROR.ALGORITHM_POLICY_MISMATCH,
      );
    }
    return Object.freeze({ id, publicKey });
  });
  return Object.freeze({
    signerId: identity.publicKeyFingerprint as ExpectedSignerV2["signerId"],
    keys: Object.freeze(keys),
  });
}

/**
 * Concrete consumer-side verifier for finalized MJKTIX V1 documents.
 *
 * This class never fetches data. All trust, roster, status, and authority-context
 * inputs are supplied through ports and can be backed by locally provisioned
 * data. Missing or stale evidence yields an indeterminate result, never a pass.
 */
export class MajikTicketVerificationService implements TicketVerifierPort {
  readonly #trustResolver: TrustResolver;
  readonly #rosterResolver: AuthoritySignerRosterResolver;
  readonly #statusResolver: TicketStatusResolver;
  readonly #holderSignerResolver?: HolderSignerResolver;
  readonly #authorityContextResolver?: AuthorityContextResolver;
  readonly #eligibilityEvaluator?: TicketEligibilityEvaluator;
  readonly #clock: ClockProvider;
  readonly #profiles: TicketProfileRegistry;
  readonly #clockSkewToleranceMs: number;

  /** Configure the verifier with independently provisioned trust and status resolvers. */
  constructor(options: MajikTicketVerificationServiceOptions) {
    if (!options?.trustResolver || !options.rosterResolver || !options.statusResolver) {
      throw new TypeError("MajikTicket verification requires trust, authenticated-roster, and ticket-status resolvers.");
    }
    const skew = options.clockSkewToleranceMs ?? 0;
    if (!Number.isSafeInteger(skew) || skew < 0 || skew > MAX_TICKET_CLOCK_SKEW_TOLERANCE_MS) {
      throw new RangeError("clockSkewToleranceMs must be an integer between 0 and five minutes.");
    }
    this.#trustResolver = options.trustResolver;
    this.#rosterResolver = options.rosterResolver;
    this.#statusResolver = options.statusResolver;
    this.#holderSignerResolver = options.holderSignerResolver;
    this.#authorityContextResolver = options.authorityContextResolver;
    this.#eligibilityEvaluator = options.eligibilityEvaluator;
    this.#clock = options.clock ?? new SystemClockProvider();
    this.#profiles = options.profiles ?? createDefaultTicketProfileRegistry();
    this.#clockSkewToleranceMs = skew;
  }

  /** Return a typed verification result; missing or stale evidence never becomes a pass. */
  async verify(
    ticket: MajikTicketDocument,
    context: TicketVerificationContext = {},
  ): Promise<TicketVerificationResult> {
    const now = this.#clock.now();
    if (!(now instanceof Date) || !Number.isFinite(now.getTime())) {
      throw new TypeError("Ticket verification clock must return a valid Date.");
    }
    const verifiedAt = now.toISOString();

    try {
      return await this.#verify(ticket, context, now, verifiedAt);
    } catch (error) {
      if (error instanceof VerificationAbort) return error.result;
      const code = error instanceof MajikTicketError
        ? error.code
        : MAJIK_TICKET_ERROR.INVALID_TICKET;
      const message = error instanceof Error
        ? error.message
        : "Ticket verification failed because an unexpected value was encountered.";
      return failed(ticket.ticketId, verifiedAt, "invalid", code, message);
    }
  }

  async #verify(
    ticket: MajikTicketDocument,
    context: TicketVerificationContext,
    now: Date,
    verifiedAt: string,
  ): Promise<TicketVerificationResult> {
    const ticketId = ticket.ticketId;
    if (ticket.format !== "MJKTIX" || ticket.protocolVersion !== 1) {
      return failed(
        ticketId,
        verifiedAt,
        "invalid",
        MAJIK_TICKET_ERROR.UNSUPPORTED_PROTOCOL_VERSION,
        "Only the explicitly supported MJKTIX V1 ticket protocol can be verified.",
      );
    }
    if (!ticket.proofs) {
      return failed(
        ticketId,
        verifiedAt,
        "invalid",
        MAJIK_TICKET_ERROR.MISSING_REQUIRED_SIGNATURE,
        "The ticket has no finalized proof bundle.",
      );
    }

    const data = ticket.toData() as TicketDocumentData;
    const requiredAlgorithms = validateAlgorithmPolicy(ticket.signingPolicy.requiredAlgorithms);
    const canonicalPayload = buildCanonicalTicketPayloadBytes(data, this.#profiles);
    const payloadDigest = createTicketDigest(canonicalPayload, HASH_ALGORITHM_ID.SHA3_512);
    const proofs = ticket.proofs as TicketProofBundle;

    // Structural binding is checked before trust lookup; it is not itself proof of authenticity.
    validateMajikTicketV1ProofBundle(
      proofs,
      ticket.validity.expiresAt,
      ticket.signingPolicy,
      ticket.holderPolicy,
    );

    const envelope = toEnvelope(proofs.signatureEnvelope.value);
    if (!envelope.isSealed || !envelope.verifySeal().valid) {
      return failed(
        ticketId,
        verifiedAt,
        "invalid",
        MAJIK_TICKET_ERROR.INVALID_SEAL,
        "The Majik Signature V2 envelope seal is missing or invalid.",
      );
    }
    const seal = envelope.seal;
    if (!seal || seal.hash.alg !== HASH_ALGORITHM_ID.SHA3_512) {
      return failed(
        ticketId,
        verifiedAt,
        "invalid",
        MAJIK_TICKET_ERROR.INVALID_SEAL,
        "The envelope seal must use the MJKTIX V1 SHA3-512 seal profile.",
      );
    }
    const policyIntegrity = envelope.verifyPolicyIntegrity();
    if (!policyIntegrity.valid) {
      return failed(
        ticketId,
        verifiedAt,
        "invalid",
        MAJIK_TICKET_ERROR.ALGORITHM_POLICY_MISMATCH,
        policyIntegrity.reason ?? "The envelope's issuer policy commitment is invalid.",
      );
    }

    const authorityResolution = await this.#resolveAuthority(ticket, verifiedAt);
    if ("status" in authorityResolution) return authorityResolution;
    const trustedAuthority = authorityResolution.authority;

    const rosterResolution = await this.#resolveRoster(ticket, now, verifiedAt);
    if ("status" in rosterResolution) return rosterResolution;
    const roster = rosterResolution.roster;

    const references = [...proofs.signerProofs];
    this.#validateProofPolicy(ticket, references, roster, verifiedAt);
    if (envelope.signatures.length !== references.length) {
      return failed(
        ticketId,
        verifiedAt,
        "invalid",
        MAJIK_TICKET_ERROR.INVALID_SIGNATURE,
        "The envelope signature count does not match the ticket's signer-proof references.",
      );
    }

    const recordsByFingerprint = new Map<string, MajikSignatureRecordV2>();
    const resolvedSigners = new Map<string, ResolvedVerificationSigner>();
    for (const record of envelope.signatures) {
      if (recordsByFingerprint.has(record.signerId)) {
        return failed(
          ticketId,
          verifiedAt,
          "invalid",
          MAJIK_TICKET_ERROR.SIGNER_POLICY_NOT_SATISFIED,
          "The signature envelope contains duplicate signer fingerprints.",
        );
      }
      recordsByFingerprint.set(record.signerId, record);
    }

    const issuedAt = Date.parse(ticket.validity.issuedAt);
    const expiresAt = Date.parse(ticket.validity.expiresAt);
    const signatureTimestamps: number[] = [];
    const satisfiedPurposes: string[] = [];

    for (const reference of references) {
      const record = recordsByFingerprint.get(reference.keyFingerprint);
      if (!record) {
        return failed(
          ticketId,
          verifiedAt,
          "invalid",
          MAJIK_TICKET_ERROR.MISSING_REQUIRED_SIGNATURE,
          "A referenced signer proof has no matching signature record.",
        );
      }
      const resolved = await this.#resolveSigner(
        ticket,
        reference,
        roster,
        requiredAlgorithms,
        now,
        verifiedAt,
        trustedAuthority,
      );
      if ("status" in resolved) return resolved;
      resolvedSigners.set(reference.signerId, resolved);

      const recordTimestamp = this.#validateRecordMetadata(
        ticket,
        reference,
        record,
        requiredAlgorithms,
        issuedAt,
        expiresAt,
        verifiedAt,
      );
      if (recordTimestamp > now.getTime() + this.#clockSkewToleranceMs) {
        return failed(
          ticketId,
          verifiedAt,
          "invalid",
          MAJIK_TICKET_ERROR.INVALID_SIGNATURE,
          "A signer record is timestamped in the future beyond the configured clock-skew tolerance.",
        );
      }
      signatureTimestamps.push(recordTimestamp);

      const transcript = createTicketSignatureTranscript(
        data,
        payloadDigest,
        PURPOSE_BY_ROLE[reference.role],
        resolved.identity,
      );
      const verificationNow = Math.min(
        Math.max(now.getTime(), recordTimestamp),
        expiresAt - 1,
      );
      const signatureResult = await MajikSignatureRecordV2.verify(
        transcript.toBytes(),
        record,
        resolved.expected,
        {
          requiredAlgorithms: [...requiredAlgorithms],
          now: new Date(verificationNow),
        },
      );
      if (!signatureResult.valid) {
        return failed(
          ticketId,
          verifiedAt,
          "invalid",
          MAJIK_TICKET_ERROR.INVALID_SIGNATURE,
          signatureResult.reason ?? "A Majik Signature V2 signer proof failed cryptographic verification.",
        );
      }
      satisfiedPurposes.push(reference.purpose);
    }

    const authorityReference = references.find((entry) => entry.role === "authority")!;
    const issuerReference = references.find((entry) => entry.role === "issuer")!;
    const latestSignerTimestamp = Math.max(...signatureTimestamps);
    const sealTimestamp = this.#canonicalTime(seal.timestamp, "proofs.envelopeSeal.timestamp");
    if (
      sealTimestamp < latestSignerTimestamp ||
      sealTimestamp < issuedAt ||
      sealTimestamp >= expiresAt ||
      sealTimestamp > now.getTime() + this.#clockSkewToleranceMs ||
      seal.sealedBy !== issuerReference.keyFingerprint
    ) {
      return failed(
        ticketId,
        verifiedAt,
        "invalid",
        MAJIK_TICKET_ERROR.INVALID_SEAL,
        "The envelope seal timestamp or sealing identity does not match the finalized ticket proof set.",
      );
    }

    const attestation = toSignatureRecord(proofs.finalizationAttestation.value);
    const attestationSigner = proofs.finalizationAttestationSigner;
    if (
      attestationSigner.signerId !== authorityReference.signerId ||
      attestationSigner.keyId !== authorityReference.keyId ||
      attestationSigner.keyFingerprint !== authorityReference.keyFingerprint ||
      !sameAlgorithms(attestationSigner.algorithms, requiredAlgorithms) ||
      attestation.signerId !== authorityReference.keyFingerprint ||
      attestation.contentType !== majikTicketSignatureContentType("finalization-attestation") ||
      attestation.validUntil !== ticket.validity.expiresAt ||
      !sameAlgorithms(attestation.algorithms, requiredAlgorithms) ||
      attestation.contentHash.alg !== HASH_ALGORITHM_ID.SHA3_512
    ) {
      return failed(
        ticketId,
        verifiedAt,
        "invalid",
        MAJIK_TICKET_ERROR.INVALID_FINALIZATION_ATTESTATION,
        "The finalization-attestation signer, purpose, algorithm set, or expiry does not match the frozen ticket policy.",
      );
    }

    const attestationTimestamp = this.#canonicalTime(
      attestation.timestamp,
      "proofs.finalizationAttestation.timestamp",
    );
    if (
      attestationTimestamp < sealTimestamp ||
      attestationTimestamp < issuedAt ||
      attestationTimestamp >= expiresAt ||
      attestationTimestamp > now.getTime() + this.#clockSkewToleranceMs
    ) {
      return failed(
        ticketId,
        verifiedAt,
        "invalid",
        MAJIK_TICKET_ERROR.INVALID_FINALIZATION_ATTESTATION,
        "The finalization attestation must be timestamped after the envelope seal and before ticket expiry.",
      );
    }

    const envelopeBytes = envelope.toCBOR();
    const envelopeDigest = createTicketDigest(envelopeBytes, HASH_ALGORITHM_ID.SHA3_512);
    const attestationBytes = buildFinalizationAttestationBytes({
      ticket: data,
      payloadDigest,
      roster,
      envelopeDigest,
      sealDigest: seal.hash,
      references,
      sealTimestamp: seal.timestamp,
      sealedBy: seal.sealedBy,
    });
    const authorityResolved = resolvedSigners.get(authorityReference.signerId);
    if (!authorityResolved || authorityResolved.identity.publicKeyFingerprint !== trustedAuthority.publicKeyFingerprint) {
      return failed(
        ticketId,
        verifiedAt,
        "invalid",
        MAJIK_TICKET_ERROR.UNTRUSTED_AUTHORITY,
        "The authority attestation signer does not match the independently trusted authority identity.",
      );
    }
    const authoritySigner = authorityResolved.identity;
    const attestationExpected = expectedSigner(authoritySigner, requiredAlgorithms);
    const attestationVerificationNow = Math.min(
      Math.max(now.getTime(), attestationTimestamp),
      expiresAt - 1,
    );
    const attestationVerification = await MajikSignatureRecordV2.verify(
      attestationBytes,
      attestation,
      attestationExpected,
      {
        requiredAlgorithms: [...requiredAlgorithms],
        now: new Date(attestationVerificationNow),
      },
    );
    if (!attestationVerification.valid) {
      return failed(
        ticketId,
        verifiedAt,
        "invalid",
        MAJIK_TICKET_ERROR.INVALID_FINALIZATION_ATTESTATION,
        attestationVerification.reason ?? "The authority finalization attestation failed cryptographic verification.",
      );
    }

    const timeEligibility = this.#evaluateTime(ticket, now, verifiedAt);
    if (timeEligibility) return timeEligibility;

    const status = await this.#resolveStatus(ticket, now, verifiedAt);
    if (status) return status;

    if (ticket.holderPolicy.mode === "bound") {
      if (context.holderPublicKeyFingerprint === undefined) {
        return indeterminate(
          ticketId,
          verifiedAt,
          MAJIK_TICKET_ERROR.PROFILE_CONTEXT_UNAVAILABLE,
          "A bound-holder ticket requires the authenticated presenter's public-key fingerprint.",
          "missing",
        );
      }
      if (context.holderPublicKeyFingerprint !== ticket.holderPolicy.publicKeyFingerprint) {
        return failed(
          ticketId,
          verifiedAt,
          "ineligible",
          MAJIK_TICKET_ERROR.TICKET_NOT_ELIGIBLE,
          "The presenting holder identity does not match the ticket's signed holder binding.",
        );
      }
    }

    const resolvedContext = await this.#resolveAuthorityContext(ticket, now, verifiedAt);
    if (resolvedContext.result) return resolvedContext.result;

    const requiresEligibilityEvaluation =
      ticket.authorityContext !== undefined ||
      context.profileContext !== undefined;
    if (requiresEligibilityEvaluation && !this.#eligibilityEvaluator) {
      return indeterminate(
        ticketId,
        verifiedAt,
        MAJIK_TICKET_ERROR.PROFILE_CONTEXT_UNAVAILABLE,
        "The ticket requires profile or caller-context evaluation, but no TicketEligibilityEvaluator is configured.",
        resolvedContext.freshness,
      );
    }

    if (this.#eligibilityEvaluator) {
      let authorization;
      try {
        authorization = await this.#eligibilityEvaluator.evaluate(ticket, {
          now: new Date(now.getTime()),
          ...(context.verifierId !== undefined ? { verifierId: context.verifierId as VerifierId } : {}),
          ...(context.profileContext !== undefined ? { callerContext: context.profileContext } : {}),
          ...(context.holderPublicKeyFingerprint !== undefined ? { holderPublicKeyFingerprint: context.holderPublicKeyFingerprint } : {}),
          ...(resolvedContext.snapshot !== undefined ? { authorityContext: resolvedContext.snapshot } : {}),
        });
      } catch (cause) {
        return indeterminate(
          ticketId,
          verifiedAt,
          MAJIK_TICKET_ERROR.PROFILE_CONTEXT_UNAVAILABLE,
          "Profile or caller-context eligibility could not be evaluated: " + errorMessage(cause),
          resolvedContext.freshness,
        );
      }
      if (authorization.ticketId !== ticketId) {
        return failed(
          ticketId,
          verifiedAt,
          "invalid",
          MAJIK_TICKET_ERROR.INVALID_TICKET,
          "The eligibility evaluator returned a result for a different ticket ID.",
        );
      }
      if (authorization.status === "denied") {
        return failed(
          ticketId,
          verifiedAt,
          "ineligible",
          authorization.reasonCode ?? MAJIK_TICKET_ERROR.TICKET_NOT_ELIGIBLE,
          authorization.reasons.join("; ") || "The ticket does not satisfy the requested profile or caller context.",
        );
      }
      if (authorization.status === "indeterminate") {
        return indeterminate(
          ticketId,
          verifiedAt,
          authorization.reasonCode ?? MAJIK_TICKET_ERROR.PROFILE_CONTEXT_UNAVAILABLE,
          authorization.reasons.join("; ") || "The eligibility evaluator could not establish the requested context.",
          resolvedContext.freshness,
        );
      }
    }

    const validResult: ValidTicketVerificationResult = {
      status: "valid",
      eligible: true,
      ticketId,
      payloadDigest,
      verifiedAt,
      authorityTrusted: true,
      contextFreshness: resolvedContext.freshness,
      satisfiedPurposes: Object.freeze(satisfiedPurposes.sort(compareUtf8)),
    };
    return Object.freeze(validResult);
  }

  async #resolveAuthority(
    ticket: MajikTicketDocument,
    verifiedAt: string,
  ): Promise<{ readonly authority: TicketAuthorityIdentity } | TicketVerificationResult> {
    let resolution;
    try {
      const authorityReference = ticket.proofs?.signerProofs.find((entry) => entry.role === "authority");
      if (!authorityReference) {
        return failed(
          ticket.ticketId,
          verifiedAt,
          "invalid",
          MAJIK_TICKET_ERROR.MISSING_REQUIRED_SIGNATURE,
          "The ticket does not contain its mandatory authority signer reference.",
        );
      }
      resolution = await this.#trustResolver.resolveAuthority(ticket.authorityId, {
        signerId: ticket.signingPolicy.authoritySignerId,
        keyId: ticket.signingPolicy.authorityKeyId,
        publicKeyFingerprint: authorityReference.keyFingerprint,
        roster: ticket.signingPolicy.roster,
        authorizedAt: ticket.validity.issuedAt,
      });
    } catch (cause) {
      return indeterminate(
        ticket.ticketId,
        verifiedAt,
        MAJIK_TICKET_ERROR.PROVIDER_UNAVAILABLE,
        "The local authority trust resolver was unavailable: " + errorMessage(cause),
        "stale",
      );
    }
    if (resolution.status !== "trusted") {
      if (resolution.status === "stale") {
        return indeterminate(
          ticket.ticketId,
          verifiedAt,
          MAJIK_TICKET_ERROR.TRUST_DATA_STALE,
          resolution.reason,
          "stale",
        );
      }
      return failed(
        ticket.ticketId,
        verifiedAt,
        "untrusted",
        MAJIK_TICKET_ERROR.UNTRUSTED_AUTHORITY,
        resolution.reason,
      );
    }
    if (
      resolution.authority.authorityId !== ticket.authorityId ||
      resolution.authority.keyId !== ticket.signingPolicy.authorityKeyId ||
      !(resolution.authority.publicKey instanceof Uint8Array) ||
      resolution.authority.publicKey.byteLength !== 32 ||
      !ticket.signingPolicy.requiredAlgorithms.every((algorithm) =>
        resolution.authority.algorithmCapabilities.includes(algorithm),
      )
    ) {
      return failed(
        ticket.ticketId,
        verifiedAt,
        "untrusted",
        MAJIK_TICKET_ERROR.UNTRUSTED_AUTHORITY,
        "The independently trusted authority identity does not match the ticket authority and policy.",
      );
    }
    return { authority: resolution.authority };
  }

  async #resolveRoster(
    ticket: MajikTicketDocument,
    now: Date,
    verifiedAt: string,
  ): Promise<{ readonly roster: AuthoritySignerRosterSnapshot } | TicketVerificationResult> {
    let resolution;
    try {
      resolution = await this.#rosterResolver.resolveRoster(
        ticket.authorityId,
        ticket.signingPolicy.roster,
      );
    } catch (cause) {
      return indeterminate(
        ticket.ticketId,
        verifiedAt,
        MAJIK_TICKET_ERROR.PROVIDER_UNAVAILABLE,
        "The local authenticated-roster resolver was unavailable: " + errorMessage(cause),
        "stale",
      );
    }
    if (resolution.status !== "authenticated") {
      if (resolution.status === "stale" || resolution.status === "missing") {
        return indeterminate(
          ticket.ticketId,
          verifiedAt,
          MAJIK_TICKET_ERROR.TRUST_DATA_STALE,
          resolution.reason,
          resolution.status === "missing" ? "missing" : "stale",
        );
      }
      return failed(
        ticket.ticketId,
        verifiedAt,
        "invalid",
        MAJIK_TICKET_ERROR.UNTRUSTED_AUTHORITY,
        resolution.reason,
      );
    }
    const roster = resolution.roster;
    const issuedAt = this.#canonicalTime(roster.issuedAt, "authorityRoster.issuedAt");
    const expiresAt = roster.expiresAt === undefined
      ? Number.POSITIVE_INFINITY
      : this.#canonicalTime(roster.expiresAt, "authorityRoster.expiresAt");
    if (
      roster.authorityId !== ticket.authorityId ||
      roster.version !== ticket.signingPolicy.roster.version ||
      !roster.digest.equals(ticket.signingPolicy.roster.digest) ||
      !createAuthoritySignerRosterDigest(roster).equals(roster.digest)
    ) {
      return failed(
        ticket.ticketId,
        verifiedAt,
        "invalid",
        MAJIK_TICKET_ERROR.UNTRUSTED_AUTHORITY,
        "The authenticated roster does not match the authority, version, or digest pinned by the ticket.",
      );
    }
    if (issuedAt > now.getTime() || expiresAt <= now.getTime()) {
      return indeterminate(
        ticket.ticketId,
        verifiedAt,
        MAJIK_TICKET_ERROR.TRUST_DATA_STALE,
        "The pinned authenticated authority roster is outside its current validity window.",
        "stale",
      );
    }
    if (
      !Array.isArray(roster.signers) ||
      roster.signers.length < 2 ||
      roster.signers.length > 128 ||
      !Array.isArray(roster.groups) ||
      roster.groups.length > 64
    ) {
      return failed(
        ticket.ticketId,
        verifiedAt,
        "invalid",
        MAJIK_TICKET_ERROR.INVALID_TICKET,
        "The authenticated authority roster exceeds supported bounds.",
      );
    }
    if (expiresAt <= issuedAt) {
      return failed(
        ticket.ticketId,
        verifiedAt,
        "invalid",
        MAJIK_TICKET_ERROR.UNTRUSTED_AUTHORITY,
        "The authenticated authority roster has an invalid validity interval.",
      );
    }
    const signerIds = new Set<string>();
    const keyIds = new Set<string>();
    const fingerprints = new Set<string>();
    for (const signer of roster.signers) {
      if (
        signerIds.has(signer.signerId) ||
        keyIds.has(signer.keyId) ||
        fingerprints.has(signer.publicKeyFingerprint)
      ) {
        return failed(
          ticket.ticketId,
          verifiedAt,
          "invalid",
          MAJIK_TICKET_ERROR.SIGNER_POLICY_NOT_SATISFIED,
          "The authenticated authority roster contains aliased signer, key, or fingerprint identifiers.",
        );
      }
      signerIds.add(signer.signerId);
      keyIds.add(signer.keyId);
      fingerprints.add(signer.publicKeyFingerprint);
    }
    const knownSignerIds = new Set(signerIds);
    const groupIds = new Set<string>();
    for (const group of roster.groups) {
      if (
        !group || typeof group.groupId !== "string" || group.groupId.length === 0 || group.groupId.length > 128 ||
        groupIds.has(group.groupId) || !Array.isArray(group.signerIds) ||
        group.signerIds.length === 0 || group.signerIds.length > roster.signers.length ||
        new Set(group.signerIds).size !== group.signerIds.length ||
        group.signerIds.some((signerId: SignerId) => !knownSignerIds.has(signerId))
      ) {
        return failed(
          ticket.ticketId,
          verifiedAt,
          "invalid",
          MAJIK_TICKET_ERROR.UNTRUSTED_AUTHORITY,
          "The authenticated authority roster contains an invalid, duplicate, or unresolved signer group.",
        );
      }
      groupIds.add(group.groupId);
    }
    return { roster };
  }

  async #resolveSigner(
    ticket: MajikTicketDocument,
    reference: TicketSignerProofReference,
    roster: AuthoritySignerRosterSnapshot,
    requiredAlgorithms: readonly KeyId[],
    now: Date,
    verifiedAt: string,
    trustedAuthority: { readonly authorityId: string; readonly keyId: string; readonly publicKeyFingerprint: string },
  ): Promise<ResolvedVerificationSigner | TicketVerificationResult> {
    if (PURPOSE_BY_ROLE[reference.role] !== reference.purpose) {
      return failed(
        ticket.ticketId,
        verifiedAt,
        "invalid",
        MAJIK_TICKET_ERROR.INVALID_SIGNATURE,
        "A signer reference uses a purpose that does not match its role.",
      );
    }
    const rosterSigner = roster.signers.find((entry) => entry.signerId === reference.signerId);
    if (reference.role !== "holder" && !rosterSigner) {
      return failed(
        ticket.ticketId,
        verifiedAt,
        "untrusted",
        MAJIK_TICKET_ERROR.UNAUTHORIZED_ISSUER,
        "A required authority, issuer, or staff signer is absent from the authenticated roster.",
      );
    }
    let identity: TicketSignerIdentity;
    if (reference.role === "holder") {
      if (ticket.holderPolicy.mode !== "bound" || !this.#holderSignerResolver) {
        return indeterminate(
          ticket.ticketId,
          verifiedAt,
          MAJIK_TICKET_ERROR.PROFILE_CONTEXT_UNAVAILABLE,
          "Bound-holder verification requires an independently configured HolderSignerResolver.",
          "missing",
        );
      }
      let holderIdentity: TicketSignerIdentity | undefined;
      try {
        holderIdentity = await this.#holderSignerResolver.resolveHolderSigner(
          ticket.holderPolicy.holderRef,
          ticket.holderPolicy.publicKeyFingerprint,
        );
      } catch (cause) {
        return indeterminate(
          ticket.ticketId,
          verifiedAt,
          MAJIK_TICKET_ERROR.PROVIDER_UNAVAILABLE,
          "The local holder identity resolver was unavailable: " + errorMessage(cause),
          "stale",
        );
      }
      if (!holderIdentity) {
        return indeterminate(
          ticket.ticketId,
          verifiedAt,
          MAJIK_TICKET_ERROR.PROFILE_CONTEXT_UNAVAILABLE,
          "The bound holder's public identity is not available in local trust data.",
          "missing",
        );
      }
      identity = holderIdentity;
    } else {
      let resolution;
      try {
        resolution = await this.#trustResolver.resolveSigner(
          ticket.authorityId,
          reference.signerId,
          ticket.signingPolicy.roster,
          {
            role: reference.role,
            ...(reference.role === "issuer" ? { principalId: ticket.issuerId, requiredScope: TICKET_ISSUANCE_SCOPE, authorizedAt: ticket.validity.issuedAt } : {}),
          },
        );
      } catch (cause) {
        return indeterminate(
          ticket.ticketId,
          verifiedAt,
          MAJIK_TICKET_ERROR.PROVIDER_UNAVAILABLE,
          "The local signer trust resolver was unavailable: " + errorMessage(cause),
          "stale",
        );
      }
      if (resolution.status !== "trusted") {
        return this.#mapSignerTrustFailure(
          ticket.ticketId,
          verifiedAt,
          reference.signerId,
          resolution,
        );
      }
      identity = resolution.signer;
    }
    if (
      identity.signerId !== reference.signerId ||
      identity.role !== reference.role ||
      identity.keyId !== reference.keyId ||
      identity.publicKeyFingerprint !== reference.keyFingerprint ||
      !sameAlgorithms(reference.algorithms, requiredAlgorithms) ||
      (reference.role !== "holder" && rosterSigner !== undefined && !sameSignerIdentity(rosterSigner, identity))
    ) {
      return failed(
        ticket.ticketId,
        verifiedAt,
        "untrusted",
        MAJIK_TICKET_ERROR.UNTRUSTED_AUTHORITY,
        "A signer proof does not match its independently trusted identity and authenticated roster descriptor.",
      );
    }
    if (
      (reference.role === "authority" &&
        (identity.principalId !== undefined && identity.principalId !== ticket.authorityId ||
          identity.keyId !== ticket.signingPolicy.authorityKeyId ||
          identity.publicKeyFingerprint !== trustedAuthority.publicKeyFingerprint)) ||
      (reference.role === "issuer" &&
        (identity.principalId !== undefined && identity.principalId !== ticket.issuerId ||
          identity.keyId !== ticket.signingPolicy.issuerKeyId))
    ) {
      return failed(
        ticket.ticketId,
        verifiedAt,
        "untrusted",
        MAJIK_TICKET_ERROR.UNTRUSTED_AUTHORITY,
        "The authority or issuer signer does not match the principal and key fixed in the ticket policy.",
      );
    }
    if (identity.notBefore !== undefined) {
      const notBefore = this.#canonicalTime(identity.notBefore, "trust.signer.notBefore");
      if (notBefore > now.getTime()) {
        return indeterminate(
          ticket.ticketId,
          verifiedAt,
          MAJIK_TICKET_ERROR.TRUST_DATA_STALE,
          "A required signer key is not yet active in the trusted signer descriptor.",
          "stale",
        );
      }
    }
    if (identity.expiresAt !== undefined) {
      const identityExpiry = this.#canonicalTime(identity.expiresAt, "trust.signer.expiresAt");
      if (identityExpiry <= now.getTime()) {
        return indeterminate(
          ticket.ticketId,
          verifiedAt,
          MAJIK_TICKET_ERROR.TRUST_DATA_STALE,
          "A required signer key has expired in the trusted signer descriptor.",
          "stale",
        );
      }
    }
    return { identity, expected: expectedSigner(identity, requiredAlgorithms) };
  }

  #mapSignerTrustFailure(
    ticketId: TicketId,
    verifiedAt: string,
    signerId: string,
    resolution: Exclude<Awaited<ReturnType<TrustResolver["resolveSigner"]>>, { readonly status: "trusted" }>,
  ): TicketVerificationResult {
    if (resolution.status === "stale") {
      return indeterminate(
        ticketId,
        verifiedAt,
        MAJIK_TICKET_ERROR.TRUST_DATA_STALE,
        resolution.reason,
        "stale",
      );
    }
    if (resolution.status === "missing") {
      return failed(
        ticketId,
        verifiedAt,
        "untrusted",
        MAJIK_TICKET_ERROR.UNTRUSTED_AUTHORITY,
        "Signer " + signerId + " is not present in independently provisioned trust data: " + resolution.reason,
      );
    }
    if (resolution.status === "unauthorized") {
      return failed(
        ticketId,
        verifiedAt,
        "policy-incomplete",
        MAJIK_TICKET_ERROR.UNAUTHORIZED_ISSUER,
        resolution.reason,
      );
    }
    return failed(
      ticketId,
      verifiedAt,
      "invalid",
      MAJIK_TICKET_ERROR.UNTRUSTED_AUTHORITY,
      resolution.reason,
    );
  }

  #validateProofPolicy(
    ticket: MajikTicketDocument,
    references: readonly TicketSignerProofReference[],
    roster: AuthoritySignerRosterSnapshot,
    verifiedAt: string,
  ): void {
    const fail = (code: MajikTicketErrorCode, message: string): never =>
      stop(failed(ticket.ticketId, verifiedAt, "policy-incomplete", code, message));

    const authority = references.filter((entry) => entry.role === "authority");
    const issuer = references.filter((entry) => entry.role === "issuer");
    const staff = references.filter((entry) => entry.role === "staff");
    const holders = references.filter((entry) => entry.role === "holder");
    if (
      authority.length !== 1 ||
      authority[0]!.signerId !== ticket.signingPolicy.authoritySignerId ||
      authority[0]!.keyId !== ticket.signingPolicy.authorityKeyId ||
      issuer.length !== 1 ||
      issuer[0]!.signerId !== ticket.signingPolicy.issuerSignerId ||
      issuer[0]!.keyId !== ticket.signingPolicy.issuerKeyId
    ) {
      fail(
        MAJIK_TICKET_ERROR.MISSING_REQUIRED_SIGNATURE,
        "Exactly one authority signature and one distinct issuer signature are required.",
      );
    }

    const seenSignerIds = new Set<string>();
    const seenKeyIds = new Set<string>();
    const seenFingerprints = new Set<string>();
    for (const reference of references) {
      if (
        seenSignerIds.has(reference.signerId) ||
        seenKeyIds.has(reference.keyId) ||
        seenFingerprints.has(reference.keyFingerprint)
      ) {
        fail(
          MAJIK_TICKET_ERROR.SIGNER_POLICY_NOT_SATISFIED,
          "A signer identity, key ID, or key fingerprint cannot satisfy more than one proof role.",
        );
      }
      seenSignerIds.add(reference.signerId);
      seenKeyIds.add(reference.keyId);
      seenFingerprints.add(reference.keyFingerprint);
      if (!sameAlgorithms(reference.algorithms, ticket.signingPolicy.requiredAlgorithms)) {
        fail(
          MAJIK_TICKET_ERROR.ALGORITHM_POLICY_MISMATCH,
          "Every signer proof must satisfy the exact algorithm set fixed by ticket policy.",
        );
      }
    }

    const staffPolicy = ticket.signingPolicy.staff;
    if (staffPolicy.mode === "none" && staff.length !== 0) {
      fail(MAJIK_TICKET_ERROR.SIGNER_POLICY_NOT_SATISFIED, "The ticket has staff signatures but its policy requires none.");
    }
    if (staffPolicy.mode === "explicit") {
      const required = [...staffPolicy.requiredSignerIds].sort(compareUtf8);
      const actual = staff.map((entry) => entry.signerId).sort(compareUtf8);
      if (!sameStringSet(required, actual)) {
        fail(MAJIK_TICKET_ERROR.MISSING_REQUIRED_SIGNATURE, "Explicit staff policy requires exactly its configured signer IDs.");
      }
    }
    if (staffPolicy.mode === "all-of" || staffPolicy.mode === "threshold") {
      if (staffPolicy.rosterVersion !== roster.version) {
        fail(MAJIK_TICKET_ERROR.TRUST_DATA_STALE, "The staff-signature policy references a different roster version.");
      }
      const group = roster.groups.find((entry) => entry.groupId === staffPolicy.groupId);
      if (!group) {
        return fail(MAJIK_TICKET_ERROR.SIGNER_POLICY_NOT_SATISFIED, "The staff policy's authenticated signer group is missing.");
      }
      if (group.signerIds.length === 0) {
        return fail(MAJIK_TICKET_ERROR.SIGNER_POLICY_NOT_SATISFIED, "The staff policy's authenticated signer group is empty.");
      }
      const groupIds = new Set(group.signerIds);
      const actualIds = staff.map((entry) => entry.signerId);
      if (actualIds.some((id) => !groupIds.has(id))) {
        fail(MAJIK_TICKET_ERROR.UNAUTHORIZED_ISSUER, "A staff signature was supplied by someone outside the required authenticated group.");
      }
      if (staffPolicy.mode === "all-of") {
        if (!sameStringSet(group.signerIds, actualIds)) {
          fail(MAJIK_TICKET_ERROR.MISSING_REQUIRED_SIGNATURE, "All-of staff policy requires every authenticated group member.");
        }
      } else if (actualIds.length < staffPolicy.requiredCount) {
        fail(MAJIK_TICKET_ERROR.MISSING_REQUIRED_SIGNATURE, "The staff signature count is below the configured K-of-N threshold.");
      }
    }

    if (ticket.holderPolicy.mode === "bearer") {
      if (holders.length !== 0 || ticket.proofs?.holderAcceptance !== undefined) {
        fail(MAJIK_TICKET_ERROR.SIGNER_POLICY_NOT_SATISFIED, "Bearer tickets cannot contain a holder-acceptance proof.");
      }
    } else {
      if (holders.length > 1 || (ticket.holderPolicy.acceptance === "required" && holders.length !== 1)) {
        fail(MAJIK_TICKET_ERROR.MISSING_REQUIRED_SIGNATURE, "Bound-holder acceptance does not satisfy the optional/required holder policy.");
      }
      if (holders.length === 1 && holders[0]!.keyFingerprint !== ticket.holderPolicy.publicKeyFingerprint) {
        fail(MAJIK_TICKET_ERROR.UNTRUSTED_AUTHORITY, "The holder signer fingerprint does not match the ticket's bound holder.");
      }
      if ((holders.length === 1) !== (ticket.proofs?.holderAcceptance !== undefined)) {
        fail(MAJIK_TICKET_ERROR.MISSING_REQUIRED_SIGNATURE, "The holder-acceptance artifact and signer reference must be present together.");
      }
    }
  }

  #validateRecordMetadata(
    ticket: MajikTicketDocument,
    reference: TicketSignerProofReference,
    record: MajikSignatureRecordV2,
    requiredAlgorithms: readonly KeyId[],
    issuedAt: number,
    expiresAt: number,
    verifiedAt: string,
  ): number {
    if (
      record.signerId !== reference.keyFingerprint ||
      record.contentType !== majikTicketSignatureContentType(reference.purpose) ||
      record.validUntil !== ticket.validity.expiresAt ||
      !sameAlgorithms(record.algorithms, requiredAlgorithms) ||
      record.contentHash.alg !== HASH_ALGORITHM_ID.SHA3_512
    ) {
      stop(failed(
        ticket.ticketId,
        verifiedAt,
        "invalid",
        MAJIK_TICKET_ERROR.INVALID_SIGNATURE,
        "A signature record's fingerprint, purpose, expiry, digest algorithm, or exact signature algorithm set does not match its signer reference.",
      ));
    }
    const timestamp = this.#canonicalTime(record.timestamp, "proofs.signature.timestamp");
    if (timestamp < issuedAt || timestamp >= expiresAt) {
      stop(failed(
        ticket.ticketId,
        verifiedAt,
        "invalid",
        MAJIK_TICKET_ERROR.INVALID_SIGNATURE,
        "A signer record timestamp is outside the ticket's signed issuance/expiry interval.",
      ));
    }
    return timestamp;
  }

  #evaluateTime(
    ticket: MajikTicketDocument,
    now: Date,
    verifiedAt: string,
  ): TicketVerificationResult | undefined {
    const issuedAt = this.#canonicalTime(ticket.validity.issuedAt, "validity.issuedAt");
    const notBefore = ticket.validity.notBefore === undefined
      ? undefined
      : this.#canonicalTime(ticket.validity.notBefore, "validity.notBefore");
    const expiresAt = this.#canonicalTime(ticket.validity.expiresAt, "validity.expiresAt");
    if (now.getTime() + this.#clockSkewToleranceMs < issuedAt) {
      return failed(
        ticket.ticketId,
        verifiedAt,
        "not-yet-valid",
        MAJIK_TICKET_ERROR.NOT_YET_VALID,
        "The ticket's signed issuance time is in the future.",
      );
    }
    if (
      notBefore !== undefined &&
      now.getTime() + this.#clockSkewToleranceMs < notBefore
    ) {
      return failed(
        ticket.ticketId,
        verifiedAt,
        "not-yet-valid",
        MAJIK_TICKET_ERROR.NOT_YET_VALID,
        "The ticket's signed notBefore time has not been reached.",
      );
    }
    if (now.getTime() >= expiresAt + this.#clockSkewToleranceMs) {
      return failed(
        ticket.ticketId,
        verifiedAt,
        "expired",
        MAJIK_TICKET_ERROR.TICKET_EXPIRED,
        "The ticket's mandatory signed expiresAt boundary has been reached.",
      );
    }
    return undefined;
  }

  async #resolveStatus(
    ticket: MajikTicketDocument,
    now: Date,
    verifiedAt: string,
  ): Promise<TicketVerificationResult | undefined> {
    let resolution;
    try {
      resolution = await this.#statusResolver.resolveStatus(
        ticket.authorityId,
        ticket.ticketId,
        verifiedAt,
      );
    } catch (cause) {
      return indeterminate(
        ticket.ticketId,
        verifiedAt,
        MAJIK_TICKET_ERROR.PROVIDER_UNAVAILABLE,
        "The local ticket-status / revocation resolver was unavailable: " + errorMessage(cause),
        "stale",
      );
    }
    if (resolution.status === "missing" || resolution.status === "stale") {
      return indeterminate(
        ticket.ticketId,
        verifiedAt,
        MAJIK_TICKET_ERROR.TRUST_DATA_STALE,
        resolution.reason,
        resolution.status === "missing" ? "missing" : "stale",
      );
    }
    if (resolution.status === "invalid") {
      return failed(
        ticket.ticketId,
        verifiedAt,
        "invalid",
        MAJIK_TICKET_ERROR.INVALID_TICKET,
        resolution.reason,
      );
    }
    if (
      resolution.authorityId !== ticket.authorityId ||
      resolution.ticketId !== ticket.ticketId ||
      typeof resolution.statusVersion !== "string" ||
      resolution.statusVersion.length === 0
    ) {
      return failed(
        ticket.ticketId,
        verifiedAt,
        "invalid",
        MAJIK_TICKET_ERROR.INVALID_TICKET,
        "Authenticated ticket-status evidence does not match the ticket or authority being verified.",
      );
    }
    const checkedAt = this.#canonicalTime(resolution.checkedAt, "ticketStatus.checkedAt");
    const validUntil = this.#canonicalTime(resolution.validUntil, "ticketStatus.validUntil");
    if (checkedAt > now.getTime() || validUntil <= now.getTime()) {
      return indeterminate(
        ticket.ticketId,
        verifiedAt,
        MAJIK_TICKET_ERROR.TRUST_DATA_STALE,
        "Authenticated ticket-status evidence is not current at the verification time.",
        "stale",
      );
    }
    if (resolution.status === "revoked") {
      const revokedAt = this.#canonicalTime(resolution.revokedAt, "ticketStatus.revokedAt");
      if (revokedAt > now.getTime() || revokedAt > checkedAt) {
        return failed(
          ticket.ticketId,
          verifiedAt,
          "invalid",
          MAJIK_TICKET_ERROR.TICKET_REVOKED,
          "The supplied revocation timestamp is in the future.",
        );
      }
      return failed(
        ticket.ticketId,
        verifiedAt,
        "revoked",
        MAJIK_TICKET_ERROR.TICKET_REVOKED,
        resolution.reason ?? "The authority has issued current authenticated revocation evidence for this ticket.",
      );
    }
    return undefined;
  }

  async #resolveAuthorityContext(
    ticket: MajikTicketDocument,
    now: Date,
    verifiedAt: string,
  ): Promise<{
    readonly snapshot?: AuthorityContextSnapshot;
    readonly freshness: AuthorityContextFreshness;
    readonly result?: TicketVerificationResult;
  }> {
    const reference = ticket.authorityContext;
    if (!reference) return { freshness: "current" };
    if (!this.#authorityContextResolver) {
      return {
        freshness: "missing",
        result: indeterminate(
          ticket.ticketId,
          verifiedAt,
          MAJIK_TICKET_ERROR.PROFILE_CONTEXT_UNAVAILABLE,
          "The ticket references authority context, but no local AuthorityContextResolver is configured.",
          "missing",
        ),
      };
    }
    let resolution;
    try {
      resolution = await this.#authorityContextResolver.resolve(reference);
    } catch (cause) {
      return {
        freshness: "stale",
        result: indeterminate(
          ticket.ticketId,
          verifiedAt,
          MAJIK_TICKET_ERROR.PROVIDER_UNAVAILABLE,
          "The local authority-context resolver was unavailable: " + errorMessage(cause),
          "stale",
        ),
      };
    }
    if (resolution.status === "missing" || resolution.status === "incomplete") {
      return {
        freshness: resolution.status,
        result: indeterminate(
          ticket.ticketId,
          verifiedAt,
          MAJIK_TICKET_ERROR.PROFILE_CONTEXT_UNAVAILABLE,
          resolution.reason,
          resolution.status,
        ),
      };
    }
    if (resolution.status === "forked") {
      return {
        freshness: "invalid",
        result: failed(
          ticket.ticketId,
          verifiedAt,
          "invalid",
          MAJIK_TICKET_ERROR.AUTHORITY_CONTEXT_FORKED,
          resolution.reason,
        ),
      };
    }
    if (resolution.status === "invalid") {
      return {
        freshness: "invalid",
        result: failed(
          ticket.ticketId,
          verifiedAt,
          "invalid",
          MAJIK_TICKET_ERROR.INVALID_TICKET,
          resolution.reason,
        ),
      };
    }
    if (resolution.status === "stale" || resolution.snapshot.freshness !== "current") {
      return {
        freshness: "stale",
        result: indeterminate(
          ticket.ticketId,
          verifiedAt,
          MAJIK_TICKET_ERROR.TRUST_DATA_STALE,
          "The authority-context revision chain is stale; current eligibility cannot be established.",
          "stale",
        ),
      };
    }
    const snapshot = resolution.snapshot;
    const issuedAt = this.#canonicalTime(snapshot.issuedAt, "authorityContext.issuedAt");
    const effectiveAt = this.#canonicalTime(snapshot.effectiveAt, "authorityContext.effectiveAt");
    if (
      snapshot.reference.authorityId !== reference.authorityId ||
      snapshot.reference.profile.id !== reference.profile.id ||
      snapshot.reference.profile.version !== reference.profile.version ||
      snapshot.reference.revision < reference.revision ||
      (snapshot.reference.revision === reference.revision && reference.digest !== undefined &&
        (!snapshot.reference.digest || !snapshot.reference.digest.equals(reference.digest))) ||
      issuedAt > now.getTime() ||
      effectiveAt > now.getTime()
    ) {
      return {
        freshness: "invalid",
        result: failed(
          ticket.ticketId,
          verifiedAt,
          "invalid",
          MAJIK_TICKET_ERROR.INVALID_TICKET,
          "Resolved authority context does not match the ticket reference or contains a future-dated revision.",
        ),
      };
    }
    return { snapshot, freshness: "current" };
  }

  #canonicalTime(value: string, field: string): number {
    assertCanonicalUtcTimestamp(value, field);
    return Date.parse(value);
  }
}

function errorMessage(error: unknown): string {
  return error instanceof Error ? error.message : "Unknown provider error.";
}

/**
 * Existing public façade retained for callers that compose a verifier port.
 * Construct MajikTicketVerificationService to use the built-in V1 verifier.
 */
export class MajikTicketVerifier implements TicketVerifierPort {
  /** Wrap a verification service or application-supplied verifier port. */
  constructor(private readonly implementation?: TicketVerifierPort) {}

  /** Delegate verification to the configured implementation. */
  async verify(
    ticket: MajikTicketDocument,
    context?: TicketVerificationContext,
  ): Promise<TicketVerificationResult> {
    if (!this.implementation) {
      throw new OperationNotImplementedError("ticket verification");
    }
    return this.implementation.verify(ticket, context);
  }
}
