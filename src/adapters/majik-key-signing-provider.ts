import { KeyId as MAJIK_KEY_IDS, MajikKey } from "@majikah/majik-key";
import type { KeyId } from "@majikah/majik-key";
import {
  HASH_ALGORITHM_ID,
  MajikSignature,
  knownSignatureAlgorithms,
  resolveSignatureAlgorithms,
} from "@majikah/majik-signature";
import {
  MAJIK_TICKET_ERROR,
  MajikTicketValidationError,
  ProviderUnavailableError,
} from "../errors/errors.js";
import type {
  TicketAuthorityIdentity,
  TicketSignatureRequest,
  TicketSignatureResponse,
  TicketSignerIdentity,
} from "../domain/types.js";
import type { TicketSignaturePurpose, TicketSignerRole } from "../domain/policy.js";
import type { OpaqueSignatureArtifact } from "../domain/proofs.js";
import {
  parseAuthorityId,
  parseAuthorityKeyId,
  parseSignerId,
} from "../identity/ids.js";
import type { AuthorityId, AuthorityKeyId, SignerId } from "../identity/ids.js";
import type { TicketAuthorityProvider } from "../ports/authority.js";
import type { SignerProvider } from "../ports/signer.js";

/**
 * A Majik Key account assigned to one authority-scoped signer identity.
 *
 * The provider never reads raw private-key getters. Majik Signature performs
 * signing through the MajikKey handle and owns its temporary secret copies.
 */
export interface MajikKeySignerBinding {
  readonly signerId: SignerId;
  readonly keyId: AuthorityKeyId;
  readonly role: TicketSignerRole;
  readonly key: MajikKey;
  /**
   * Optional allow-list of algorithms for this binding. When omitted, the
   * provider snapshots the intersection of the account's signature-purpose
   * keys and the algorithms registered by Majik Signature.
   */
  readonly algorithms?: readonly KeyId[];
}

/** Maps one authority principal to its authority-role signer binding. */
export interface MajikKeyAuthorityBinding {
  readonly authorityId: AuthorityId;
  readonly signerId: SignerId;
}

/** Configuration for the Majik Key-backed signer and authority provider. */
export interface MajikKeySigningProviderOptions {
  readonly signers: readonly MajikKeySignerBinding[];
  readonly authorities?: readonly MajikKeyAuthorityBinding[];
}

interface ResolvedMajikKeySignerBinding {
  readonly signerId: SignerId;
  readonly keyId: AuthorityKeyId;
  readonly role: TicketSignerRole;
  readonly key: MajikKey;
  readonly algorithms: readonly KeyId[];
}

const SIGNATURE_CONTENT_TYPE = "application/vnd.majikah.mjktix";

const PURPOSE_ROLE: Readonly<Record<TicketSignaturePurpose, TicketSignerRole>> =
  Object.freeze({
    "ticket-authority": "authority",
    "ticket-issuer": "issuer",
    "staff-cosign": "staff",
    "holder-acceptance": "holder",
    "finalization-attestation": "authority",
  });

/**
 * Signed Majik Signature V2 content-type discriminator for one MJKTIX purpose.
 *
 * This is an application-level marker, not a claim that the proposed MJKTIX
 * media type has completed IANA registration. Verifiers must still validate
 * the signer role and purpose against authenticated policy.
 */
export function majikTicketSignatureContentType(
  purpose: TicketSignaturePurpose,
): string {
  return SIGNATURE_CONTENT_TYPE + "; purpose=" + purpose;
}

const AUTHORITY_PURPOSES = new Set<TicketSignaturePurpose>([
  "ticket-authority",
  "finalization-attestation",
]);

function compareText(left: string, right: string): number {
  return left < right ? -1 : left > right ? 1 : 0;
}

function invalidBinding(message: string, field: string): never {
  throw new MajikTicketValidationError(
    message,
    field,
    MAJIK_TICKET_ERROR.INVALID_POLICY,
  );
}

function unauthorized(message: string, field: string): never {
  throw new MajikTicketValidationError(
    message,
    field,
    MAJIK_TICKET_ERROR.UNAUTHORIZED_ISSUER,
  );
}

function signatureCapabilities(key: MajikKey): readonly KeyId[] {
  const accountSigningKeys = new Set(
    key.listKeys()
      .filter((entry) => entry.purpose === "signature")
      .map((entry) => entry.id),
  );
  const registeredAlgorithms = knownSignatureAlgorithms()
    .map((handler) => handler.keyId)
    .filter((id) => accountSigningKeys.has(id));

  return Object.freeze(
    [...registeredAlgorithms].sort(compareText),
  );
}

function resolveBindingAlgorithms(
  key: MajikKey,
  requested?: readonly KeyId[],
): readonly KeyId[] {
  const available = signatureCapabilities(key);
  if (available.length === 0) {
    invalidBinding(
      "The MajikKey account has no signature algorithm supported by Majik Signature.",
      "algorithms",
    );
  }

  const selected = requested === undefined ? available : requested;
  if (!Array.isArray(selected) || selected.length === 0) {
    invalidBinding("At least one signing algorithm must be configured.", "algorithms");
  }

  let resolved: readonly KeyId[];
  try {
    resolved = resolveSignatureAlgorithms(selected).map((handler) => handler.keyId);
  } catch (cause) {
    throw new MajikTicketValidationError(
      "The configured signing algorithms are not supported by Majik Signature.",
      "algorithms",
      MAJIK_TICKET_ERROR.UNSUPPORTED_ALGORITHM,
      cause,
    );
  }

  const availableSet = new Set(available);
  const unavailable = resolved.filter((algorithm) => !availableSet.has(algorithm));
  if (unavailable.length > 0) {
    throw new MajikTicketValidationError(
      "The MajikKey account does not contain every configured signature key.",
      "algorithms",
      MAJIK_TICKET_ERROR.ALGORITHM_POLICY_MISMATCH,
    );
  }

  return Object.freeze([...resolved]);
}

/**
 * Signs ticket-purpose statements through Majik Key and Majik Signature V2.
 *
 * A provider instance represents one authority-scoped signer namespace:
 * signer IDs and authority key IDs must be unique within that instance.
 * Authority bindings point to a signer whose role is explicitly "authority".
 *
 * The adapter only produces signer records. It does not create envelope
 * policies, collect a complete proof set, seal envelopes, or finalize tickets.
 */
export class MajikKeySigningProvider
implements SignerProvider, TicketAuthorityProvider {
  readonly #signers = new Map<SignerId, ResolvedMajikKeySignerBinding>();
  readonly #authorities = new Map<AuthorityId, SignerId>();
  readonly #authoritySignerIds = new Set<SignerId>();

  constructor(options: MajikKeySigningProviderOptions) {
    if (!options || !Array.isArray(options.signers) || options.signers.length === 0) {
      invalidBinding("At least one signer binding is required.", "signers");
    }

    const seenKeyIds = new Set<AuthorityKeyId>();
    const seenKeyFingerprints = new Set<string>();
    for (const input of options.signers) {
      const signerId = parseSignerId(input.signerId);
      const keyId = parseAuthorityKeyId(input.keyId);

      if (this.#signers.has(signerId)) {
        invalidBinding("Signer IDs must be unique within a provider.", "signers");
      }
      if (seenKeyIds.has(keyId)) {
        invalidBinding("Authority key IDs must be unique within a provider.", "signers");
      }
      if (!(input.key instanceof MajikKey)) {
        invalidBinding("Every signer binding must contain a MajikKey instance.", "signers.key");
      }
      if (
        input.role !== "authority" &&
        input.role !== "issuer" &&
        input.role !== "staff" &&
        input.role !== "holder"
      ) {
        invalidBinding("Signer role is not supported.", "signers.role");
      }
      if (!input.key.hasKey(MAJIK_KEY_IDS.X25519)) {
        invalidBinding("MajikKey account is missing its X25519 identity key.", "signers.key");
      }
      if (seenKeyFingerprints.has(input.key.fingerprint)) {
        invalidBinding(
          "One MajikKey fingerprint cannot be bound to multiple signer IDs.",
          "signers.key",
        );
      }

      const binding: ResolvedMajikKeySignerBinding = Object.freeze({
        signerId,
        keyId,
        role: input.role,
        key: input.key,
        algorithms: resolveBindingAlgorithms(input.key, input.algorithms),
      });
      this.#signers.set(signerId, binding);
      seenKeyIds.add(keyId);
      seenKeyFingerprints.add(input.key.fingerprint);
    }

    for (const authority of options.authorities ?? []) {
      const authorityId = parseAuthorityId(authority.authorityId);
      const signerId = parseSignerId(authority.signerId);
      if (this.#authorities.has(authorityId)) {
        invalidBinding("Authority IDs must be unique within a provider.", "authorities");
      }

      if (this.#authoritySignerIds.has(signerId)) {
        invalidBinding("An authority signer cannot be mapped to multiple authority IDs.", "authorities.signerId");
      }

      const signer = this.#signers.get(signerId);
      if (!signer || signer.role !== "authority") {
        invalidBinding(
          "Every authority binding must reference a configured authority-role signer.",
          "authorities.signerId",
        );
      }

      this.#authorities.set(authorityId, signerId);
      this.#authoritySignerIds.add(signerId);
    }

    for (const signer of this.#signers.values()) {
      if (signer.role === "authority" && !this.#authoritySignerIds.has(signer.signerId)) {
        invalidBinding(
          "Every authority-role signer must be linked to an authority ID.",
          "authorities",
        );
      }
    }
  }

  /** Resolve public signer identity and supported signature algorithms. */
  async resolveSigner(signerId: SignerId): Promise<TicketSignerIdentity | undefined> {
    const binding = this.#signers.get(parseSignerId(signerId));
    if (!binding) return undefined;

    return Object.freeze({
      signerId: binding.signerId,
      role: binding.role,
      keyId: binding.keyId,
      publicKeyFingerprint: binding.key.fingerprint,
      algorithmCapabilities: binding.algorithms,
    });
  }

  /** Resolve an authority using its independently configured MajikKey account. */
  async resolveAuthority(authorityId: AuthorityId): Promise<TicketAuthorityIdentity | undefined> {
    const signerId = this.#authorities.get(parseAuthorityId(authorityId));
    if (!signerId) return undefined;

    const binding = this.#signers.get(signerId);
    if (!binding || binding.role !== "authority") return undefined;

    return Object.freeze({
      authorityId: parseAuthorityId(authorityId),
      keyId: binding.keyId,
      publicKeyFingerprint: binding.key.fingerprint,
      publicKey: Uint8Array.from(binding.key.getPublicKey(MAJIK_KEY_IDS.X25519)),
      algorithmCapabilities: binding.algorithms,
    });
  }

  /**
   * Sign issuer, staff, or holder statements. Authority-purpose statements must
   * use signAuthority() so they cannot bypass the authority-provider boundary.
   */
  async sign(request: TicketSignatureRequest): Promise<TicketSignatureResponse> {
    if (AUTHORITY_PURPOSES.has(request.purpose)) {
      unauthorized(
        "Authority-purpose signatures must be requested through signAuthority().",
        "purpose",
      );
    }
    return this.#signWithRole(request, PURPOSE_ROLE[request.purpose]);
  }

  /** Sign the mandatory authority statement or the finalization attestation. */
  async signAuthority(request: TicketSignatureRequest): Promise<TicketSignatureResponse> {
    if (!AUTHORITY_PURPOSES.has(request.purpose)) {
      unauthorized(
        "The authority provider only signs ticket-authority or finalization-attestation statements.",
        "purpose",
      );
    }
    if (!this.#authoritySignerIds.has(parseSignerId(request.signerId))) {
      unauthorized("Signer is not configured as a ticket authority.", "signerId");
    }
    return this.#signWithRole(request, "authority");
  }

  async #signWithRole(
    request: TicketSignatureRequest,
    expectedRole: TicketSignerRole,
  ): Promise<TicketSignatureResponse> {
    const signerId = parseSignerId(request.signerId);
    const keyId = parseAuthorityKeyId(request.keyId);
    const binding = this.#signers.get(signerId);
    if (!binding) unauthorized("Signer is not configured in this provider.", "signerId");
    if (binding.keyId !== keyId) {
      unauthorized("Requested authority key ID does not match the configured signer.", "keyId");
    }
    if (binding.role !== expectedRole || PURPOSE_ROLE[request.purpose] !== binding.role) {
      unauthorized("Signer role does not satisfy the requested signature purpose.", "purpose");
    }
    if (!(request.payload instanceof Uint8Array) || request.payload.byteLength === 0) {
      throw new MajikTicketValidationError(
        "Signature payload must be a non-empty Uint8Array.",
        "payload",
        MAJIK_TICKET_ERROR.INVALID_TICKET,
      );
    }
    if (binding.key.isLocked) {
      throw new ProviderUnavailableError("MajikKey signer is locked");
    }

    const selectedAlgorithms = resolveBindingAlgorithms(
      binding.key,
      request.requiredAlgorithms,
    );
    const allowedAlgorithms = new Set(binding.algorithms);
    if (selectedAlgorithms.some((algorithm) => !allowedAlgorithms.has(algorithm))) {
      throw new MajikTicketValidationError(
        "Requested algorithms exceed the signer binding's configured capabilities.",
        "requiredAlgorithms",
        MAJIK_TICKET_ERROR.ALGORITHM_POLICY_MISMATCH,
      );
    }

    const contentType = majikTicketSignatureContentType(request.purpose);
    const record = await MajikSignature.v2.sign(
      Uint8Array.from(request.payload),
      binding.key,
      {
        algorithms: selectedAlgorithms,
        hashAlgorithm: HASH_ALGORITHM_ID.SHA3_512,
        contentType,
        ...(request.validUntil !== undefined ? { validUntil: request.validUntil } : {}),
      },
    );

    const evidence: OpaqueSignatureArtifact = Object.freeze({
      provider: "@majikah/majik-signature",
      version: 2,
      value: record.toJSON(),
    });

    return Object.freeze({
      signerId: binding.signerId,
      keyId: binding.keyId,
      purpose: request.purpose,
      algorithms: Object.freeze([...record.algorithms]),
      signedAt: record.timestamp,
      ...(record.validUntil !== undefined ? { validUntil: record.validUntil } : {}),
      evidence,
    });
  }
}
