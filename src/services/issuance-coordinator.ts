import {
  HASH_ALGORITHM_ID,
  MajikHash,
  MajikSignatureEnvelopeV2,
  MajikSignatureRecordV2,
  base64ToBytes,
  resolveSignatureAlgorithms,
  bytesToBase64,
} from "@majikah/majik-signature";
import type { ExpectedSignerV2 } from "@majikah/majik-signature";
import type { KeyId } from "@majikah/majik-key";
import type { AuthorityKeyFingerprint } from "../identity/digests.js";
import { createTicketDigest } from "../identity/digests.js";
import {
  parseAuthorityId,
  parseAuthorityKeyId,
  parseIssuerId,
  parseMajikKeyFingerprint,
  parseSignerId,
} from "../identity/ids.js";
import type { AuthorityId, SignerId } from "../identity/ids.js";
import { encodeDeterministicCbor } from "../cbor/deterministic-cbor.js";
import type { DeterministicCborValue } from "../cbor/deterministic-cbor.js";
import { MajikTicketDraft } from "../domain/draft.js";
import type {
  FinalizedTicketData,
  TicketSignatureRequest,
  TicketSignerIdentity,
} from "../domain/types.js";
import type {
  TicketSignaturePurpose,
  TicketSignerRole,
  TicketSigningPolicy,
} from "../domain/policy.js";
import type {
  PendingTicket,
  TicketProofBundle,
  TicketSignerProofReference,
} from "../domain/proofs.js";
import { FinalizedTicket } from "../domain/ticket-document.js";
import {
  MAJIK_TICKET_ERROR,
  MajikTicketValidationError,
  ProviderUnavailableError,
  TicketTrustError,
} from "../errors/errors.js";
import type { ClockProvider } from "../ports/clock.js";
import { SystemClockProvider } from "../ports/clock.js";
import type { TicketAuthorityProvider } from "../ports/authority.js";
import type { SignerProvider } from "../ports/signer.js";
import type { TrustResolver } from "../ports/trust.js";
import type {
  AuthoritySignerRosterResolver,
  AuthoritySignerRosterSnapshot,
} from "../ports/authority-manifest.js";
import { createAuthoritySignerRosterDigest } from "../ports/authority-manifest.js";
import type { HolderSignerResolver } from "../ports/holder-signer.js";
import type { TicketAuthorityIdentity } from "../domain/types.js";
import type { TicketProfileRegistry } from "../profiles/registry.js";
import type { TicketIssuerPort } from "./issuer.js";
import { createDefaultTicketProfileRegistry } from "../profiles/registry.js";
import {
  MajikTicketIssuanceSnapshotFactory,
  type MajikTicketIssuanceSnapshot,
  type TicketIssuanceSignaturePurpose,
} from "./issuance-snapshot.js";
import { majikTicketSignatureContentType } from "../domain/signature-content-type.js";
import { validateMajikTicketV1ProofBundle } from "../protocol/v1/wire.js";
import { assertCanonicalUtcTimestamp } from "../validation/common.js";

interface ResolvedSigner {
  readonly identity: TicketSignerIdentity;
  readonly expected: ExpectedSignerV2;
  readonly purpose: Exclude<TicketSignaturePurpose, "finalization-attestation">;
  readonly required: boolean;
}

interface AuthorizationContext {
  readonly roster: AuthoritySignerRosterSnapshot;
  readonly authority: TicketAuthorityIdentity;
  readonly signers: ReadonlyMap<SignerId, ResolvedSigner>;
  readonly requiredSignerIds: ReadonlySet<SignerId>;
  readonly staffRequirement:
    | { readonly mode: "none" }
    | { readonly mode: "all-of"; readonly signerIds: readonly SignerId[] }
    | { readonly mode: "threshold"; readonly signerIds: readonly SignerId[]; readonly requiredCount: number };
  readonly optionalSignerIds: ReadonlySet<SignerId>;
}

interface IssuanceState {
  readonly draft: MajikTicketDraft;
  readonly snapshot: MajikTicketIssuanceSnapshot;
  readonly context: AuthorizationContext;
  envelope: MajikSignatureEnvelopeV2;
  proofReferences: Map<SignerId, TicketSignerProofReference>;
  records: Map<SignerId, MajikSignatureRecordV2>;
  inFlight: boolean;
  consumed: boolean;
}

/** Dependencies for the complete V1 multi-party ticket issuance workflow. */
export interface MajikTicketIssuanceCoordinatorOptions {
  readonly signerProvider: SignerProvider;
  readonly authorityProvider: TicketAuthorityProvider;
  readonly trustResolver: TrustResolver;
  readonly rosterResolver: AuthoritySignerRosterResolver;
  readonly holderSignerResolver?: HolderSignerResolver;
  readonly clock?: ClockProvider;
  readonly profiles?: TicketProfileRegistry;
  readonly snapshotFactory?: MajikTicketIssuanceSnapshotFactory;
}

function invalid(message: string, field: string, code: MajikTicketValidationError["code"] = MAJIK_TICKET_ERROR.INVALID_POLICY): never {
  throw new MajikTicketValidationError(message, field, code);
}

function compareText(left: string, right: string): number {
  return left < right ? -1 : left > right ? 1 : 0;
}

function sorted(values: readonly string[]): string[] {
  return [...values].sort(compareText);
}

function sameStringSet(left: readonly string[], right: readonly string[]): boolean {
  const a = sorted(left);
  const b = sorted(right);
  return a.length === b.length && a.every((value, index) => value === b[index]);
}

function sameBytes(left: Uint8Array, right: Uint8Array): boolean {
  return left.byteLength === right.byteLength && left.every((value, index) => value === right[index]);
}

function sameIdentity(left: TicketSignerIdentity, right: TicketSignerIdentity): boolean {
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

  const leftKeys = [...(left.verificationKeys ?? [])].sort((a, b) => compareText(a.id, b.id));
  const rightKeys = [...(right.verificationKeys ?? [])].sort((a, b) => compareText(a.id, b.id));
  return leftKeys.length === rightKeys.length && leftKeys.every((entry, index) =>
    entry.id === rightKeys[index]?.id && entry.publicKey === rightKeys[index]?.publicKey,
  );
}

function freezeSignerIdentity(identity: TicketSignerIdentity): TicketSignerIdentity {
  return Object.freeze({
    signerId: identity.signerId,
    role: identity.role,
    keyId: identity.keyId,
    publicKeyFingerprint: identity.publicKeyFingerprint,
    algorithmCapabilities: Object.freeze([...identity.algorithmCapabilities]),
    verificationKeys: Object.freeze(identity.verificationKeys.map((entry) =>
      Object.freeze({ id: entry.id, publicKey: entry.publicKey }),
    )),
    ...(identity.principalId !== undefined ? { principalId: identity.principalId } : {}),
    ...(identity.notBefore !== undefined ? { notBefore: identity.notBefore } : {}),
    ...(identity.expiresAt !== undefined ? { expiresAt: identity.expiresAt } : {}),
    ...(identity.scopes !== undefined ? { scopes: Object.freeze([...identity.scopes]) } : {}),
  });
}

function freezeAuthorityRoster(roster: AuthoritySignerRosterSnapshot): AuthoritySignerRosterSnapshot {
  return Object.freeze({
    authorityId: roster.authorityId,
    version: roster.version,
    issuedAt: roster.issuedAt,
    ...(roster.expiresAt !== undefined ? { expiresAt: roster.expiresAt } : {}),
    digest: roster.digest,
    signers: Object.freeze(roster.signers.map(freezeSignerIdentity)),
    groups: Object.freeze(roster.groups.map((group) => Object.freeze({
      groupId: group.groupId,
      signerIds: Object.freeze([...group.signerIds]),
    }))),
  });
}

function digestToCbor(digest: MajikHash): DeterministicCborValue {
  const json = digest.toCBOR();
  return new Map<string, DeterministicCborValue>([
    ["alg", json.alg],
    ["hash", Uint8Array.from(json.hash)],
  ]);
}

function concatBytes(prefix: Uint8Array, body: Uint8Array): Uint8Array {
  const result = new Uint8Array(prefix.byteLength + body.byteLength);
  result.set(prefix, 0);
  result.set(body, prefix.byteLength);
  return result;
}

function purposeForRole(role: TicketSignerRole): Exclude<TicketSignaturePurpose, "finalization-attestation"> {
  switch (role) {
    case "authority": return "ticket-authority";
    case "issuer": return "ticket-issuer";
    case "staff": return "staff-cosign";
    case "holder": return "holder-acceptance";
  }
}

function validateIdentityDescriptor(
  identity: TicketSignerIdentity,
  role: TicketSignerRole,
  requiredAlgorithms: readonly KeyId[],
): ExpectedSignerV2 {
  if (!identity || identity.role !== role) {
    invalid("Authenticated signer role does not satisfy the required ticket role.", "signer.role", MAJIK_TICKET_ERROR.SIGNER_POLICY_NOT_SATISFIED);
  }
  parseSignerId(identity.signerId);
  parseAuthorityKeyId(identity.keyId);
  parseMajikKeyFingerprint(identity.publicKeyFingerprint, "signer.publicKeyFingerprint");
  if (identity.principalId !== undefined) {
    if (role === "authority") parseAuthorityId(identity.principalId);
    if (role === "issuer") parseIssuerId(identity.principalId);
    if (identity.principalId.length === 0 || identity.principalId.length > 256) {
      invalid("Signer principal identifiers must be non-empty and bounded.", "signer.principalId", MAJIK_TICKET_ERROR.INVALID_IDENTIFIER);
    }
  }
  if (identity.scopes !== undefined) {
    if (!Array.isArray(identity.scopes) || identity.scopes.length > 64 ||
        identity.scopes.some((scope) => typeof scope !== "string" || scope.length === 0 || scope.length > 128) ||
        new Set(identity.scopes).size !== identity.scopes.length) {
      invalid("Signer scopes must be a bounded, unique set of non-empty strings.", "signer.scopes");
    }
  }
  if (
    !Array.isArray(identity.algorithmCapabilities) ||
    identity.algorithmCapabilities.length === 0 ||
    identity.algorithmCapabilities.length > 8 ||
    !Array.isArray(identity.verificationKeys) ||
    identity.verificationKeys.length !== identity.algorithmCapabilities.length
  ) {
    invalid("Signer descriptor must contain a bounded, non-empty algorithm capability set and one public key per capability.", "signer.verificationKeys");
  }
  const capabilities = new Set(identity.algorithmCapabilities);
  if (capabilities.size !== identity.algorithmCapabilities.length) {
    invalid("Signer algorithm capabilities must not contain duplicates.", "signer.algorithmCapabilities");
  }
  try {
    resolveSignatureAlgorithms(identity.algorithmCapabilities);
  } catch (cause) {
    throw new MajikTicketValidationError(
      "Signer descriptor contains an unsupported or non-signature algorithm.",
      "signer.algorithmCapabilities",
      MAJIK_TICKET_ERROR.UNSUPPORTED_ALGORITHM,
      cause,
    );
  }
  if (requiredAlgorithms.some((algorithm) => !capabilities.has(algorithm))) {
    invalid("Signer does not support the exact ticket-required algorithm set.", "signer.algorithmCapabilities", MAJIK_TICKET_ERROR.ALGORITHM_POLICY_MISMATCH);
  }
  const keyById = new Map<string, string>();
  for (const entry of identity.verificationKeys) {
    if (!entry || typeof entry.id !== "string" || typeof entry.publicKey !== "string" || keyById.has(entry.id) || !capabilities.has(entry.id as KeyId)) {
      invalid("Signer verification-key descriptors must match the unique capability IDs.", "signer.verificationKeys");
    }
    try {
      if (entry.publicKey.length === 0 || bytesToBase64(base64ToBytes(entry.publicKey)) !== entry.publicKey) {
        invalid("Public verification keys must use canonical Base64.", "signer.verificationKeys");
      }
    } catch (cause) {
      throw new MajikTicketValidationError(
        "A signer verification key is not valid canonical Base64.",
        "signer.verificationKeys",
        MAJIK_TICKET_ERROR.INVALID_IDENTIFIER,
        cause,
      );
    }
    keyById.set(entry.id, entry.publicKey);
  }
  const keys = [...requiredAlgorithms].sort(compareText).map((id) => {
    const publicKey = keyById.get(id);
    if (!publicKey) {
      invalid("Signer descriptor is missing a public key for a required algorithm.", "signer.verificationKeys", MAJIK_TICKET_ERROR.ALGORITHM_POLICY_MISMATCH);
    }
    return { id, publicKey };
  });
  return {
    signerId: identity.publicKeyFingerprint as ExpectedSignerV2["signerId"],
    keys,
  };
}

/**
 * Coordinates authority-authenticated signer resolution, mandatory signatures,
 * policy-bound V2 envelope assembly, proof collection, sealing, and authority
 * finalization attestation. It owns no MajikEvent implementation and imports no
 * MajikEvent package; host integrations implement the injected resolver ports.
 */
export class MajikTicketIssuanceCoordinator implements TicketIssuerPort {
  readonly #signerProvider: SignerProvider;
  readonly #authorityProvider: TicketAuthorityProvider;
  readonly #trustResolver: TrustResolver;
  readonly #rosterResolver: AuthoritySignerRosterResolver;
  readonly #holderSignerResolver?: HolderSignerResolver;
  readonly #clock: ClockProvider;
  readonly #profiles: TicketProfileRegistry;
  readonly #snapshotFactory: MajikTicketIssuanceSnapshotFactory;
  readonly #states = new WeakMap<PendingTicket, IssuanceState>();

  constructor(options: MajikTicketIssuanceCoordinatorOptions) {
    if (!options?.signerProvider || !options.authorityProvider || !options.trustResolver || !options.rosterResolver) {
      throw new ProviderUnavailableError("MajikTicket issuance requires signer, authority, trust, and authenticated-roster providers.");
    }
    this.#signerProvider = options.signerProvider;
    this.#authorityProvider = options.authorityProvider;
    this.#trustResolver = options.trustResolver;
    this.#rosterResolver = options.rosterResolver;
    this.#holderSignerResolver = options.holderSignerResolver;
    this.#clock = options.clock ?? new SystemClockProvider();
    this.#profiles = options.profiles ?? createDefaultTicketProfileRegistry();
    this.#snapshotFactory = options.snapshotFactory ?? new MajikTicketIssuanceSnapshotFactory({
      clock: this.#clock,
      profiles: this.#profiles,
    });
  }

  /** Freeze claims, resolve trusted signers, then collect authority and issuer signatures. */
  async issue(draft: MajikTicketDraft): Promise<PendingTicket> {
    const snapshot = this.#snapshotFactory.create(draft);
    this.#currentTimestamp(snapshot);
    const context = await this.#resolveAuthorization(snapshot);
    const issuer = context.signers.get(snapshot.signingPolicy.issuerSignerId)!;
    const authority = context.signers.get(snapshot.signingPolicy.authoritySignerId)!;

    let envelope = MajikSignatureEnvelopeV2.empty().withPolicy(
      {
        signers: {
          mode: "allowlist",
          allowedSigners: [...context.signers.values()].map((entry) => entry.expected),
        },
        algorithms: { mode: "issuer" },
      },
      issuer.expected.signerId,
    );
    const policyHash = envelope.createPolicyHash(
      [...snapshot.signingPolicy.requiredAlgorithms],
      HASH_ALGORITHM_ID.SHA3_512,
    );

    const proofReferences = new Map<SignerId, TicketSignerProofReference>();
    const records = new Map<SignerId, MajikSignatureRecordV2>();
    const issuerRecord = await this.#sign(
      snapshot,
      issuer,
      "ticket-issuer",
      false,
      policyHash,
    );
    envelope = envelope.withSignature(issuerRecord);
    proofReferences.set(issuer.identity.signerId, this.#proofReference(issuer, "ticket-issuer"));
    records.set(issuer.identity.signerId, issuerRecord);

    const authorityRecord = await this.#sign(
      snapshot,
      authority,
      "ticket-authority",
      true,
    );
    envelope = envelope.withSignature(authorityRecord);
    proofReferences.set(authority.identity.signerId, this.#proofReference(authority, "ticket-authority"));
    records.set(authority.identity.signerId, authorityRecord);

    const state: IssuanceState = {
      draft,
      snapshot,
      context,
      envelope,
      proofReferences,
      records,
      inFlight: false,
      consumed: false,
    };
    return this.#createPending(state);
  }

  /** Collect one pre-authorized staff or holder signature and return a new pending handle. */
  async collectSignature(pending: PendingTicket, signerId: SignerId): Promise<PendingTicket> {
    const state = this.#requireActive(pending);
    if (state.inFlight) {
      invalid("Another operation is already using this pending issuance handle.", "pending", MAJIK_TICKET_ERROR.SIGNER_POLICY_NOT_SATISFIED);
    }
    const signer = state.context.signers.get(signerId);
    if (!signer || (signer.identity.role !== "staff" && signer.identity.role !== "holder")) {
      invalid("Signer is not an authorized outstanding staff or bound-holder participant.", "signerId", MAJIK_TICKET_ERROR.UNAUTHORIZED_ISSUER);
    }
    if (state.records.has(signerId)) {
      invalid("A signer identity cannot contribute more than one proof.", "signerId", MAJIK_TICKET_ERROR.SIGNER_POLICY_NOT_SATISFIED);
    }

    state.inFlight = true;
    try {
      const record = await this.#sign(state.snapshot, signer, signer.purpose, false);
      const envelope = state.envelope.withSignature(record);
      const references = new Map(state.proofReferences);
      const records = new Map(state.records);
      references.set(signerId, this.#proofReference(signer, signer.purpose));
      records.set(signerId, record);
      const next: IssuanceState = {
        ...state,
        envelope,
        proofReferences: references,
        records,
        inFlight: false,
        consumed: false,
      };
      state.consumed = true;
      return this.#createPending(next);
    } catch (error) {
      state.inFlight = false;
      throw error;
    }
  }

  /** Revalidate the authorization context, verify all proofs, seal, attest, and emit a FinalizedTicket. */
  async finalize(pending: PendingTicket): Promise<FinalizedTicket> {
    const state = this.#requireActive(pending);
    if (state.inFlight) {
      invalid("Another operation is already using this pending issuance handle.", "pending", MAJIK_TICKET_ERROR.SIGNER_POLICY_NOT_SATISFIED);
    }
    const missing = [...state.context.requiredSignerIds].filter((id) => !state.records.has(id));
    const missingStaff = state.context.staffRequirement.mode === "threshold"
      ? Math.max(0, state.context.staffRequirement.requiredCount -
          state.context.staffRequirement.signerIds.filter((id) => state.records.has(id)).length)
      : state.context.staffRequirement.mode === "all-of"
        ? state.context.staffRequirement.signerIds.filter((id) => !state.records.has(id)).length
        : 0;
    if (missing.length > 0 || missingStaff > 0) {
      invalid("Required staff or holder signatures are still missing.", "pending.missingSignerIds", MAJIK_TICKET_ERROR.MISSING_REQUIRED_SIGNATURE);
    }

    state.inFlight = true;
    try {
      this.#currentTimestamp(state.snapshot);
      const freshContext = await this.#resolveAuthorization(state.snapshot);
      this.#assertAuthorizationUnchanged(state.context, freshContext);
      if (state.envelope.signatures.length !== state.proofReferences.size) {
        invalid("Envelope signature records and signer-proof references are not one-to-one.", "proofs.signerProofs", MAJIK_TICKET_ERROR.SIGNER_POLICY_NOT_SATISFIED);
      }

      for (const [signerId, reference] of state.proofReferences) {
        const signer = freshContext.signers.get(signerId);
        const record = state.records.get(signerId);
        if (!signer || !record) {
          invalid("A collected signer is no longer present in the authenticated roster.", "proofs.signerProofs", MAJIK_TICKET_ERROR.SIGNER_POLICY_NOT_SATISFIED);
        }
        if (reference.purpose === "finalization-attestation") {
          invalid(
            "The finalization attestation is not an envelope signer proof.",
            "proofs.signerProofs.purpose",
            MAJIK_TICKET_ERROR.INVALID_FINALIZATION_ATTESTATION,
          );
        }
        const transcript = state.snapshot.createSignatureTranscript(reference.purpose, signer.identity);
        const request = transcript.toSignatureRequest(
          state.snapshot.expiresAt,
          undefined,
          record.timestamp,
        );
        await this.#verifyRecord(record, request, signer);
      }

      const policyIntegrity = state.envelope.verifyPolicyIntegrity();
      if (!policyIntegrity.valid) {
        invalid(policyIntegrity.reason ?? "Majik Signature envelope policy commitment is invalid.", "proofs.signatureEnvelope", MAJIK_TICKET_ERROR.ALGORITHM_POLICY_MISMATCH);
      }
      const issuer = freshContext.signers.get(state.snapshot.signingPolicy.issuerSignerId)!;
      const sealTimestamp = this.#currentTimestamp(state.snapshot);
      const sealedEnvelope = state.envelope.withSeal(
        issuer.identity.publicKeyFingerprint,
        sealTimestamp,
        HASH_ALGORITHM_ID.SHA3_512,
      );
      if (!sealedEnvelope.verifySeal().valid || !sealedEnvelope.seal) {
        invalid("Majik Signature envelope seal does not verify.", "proofs.envelopeSeal", MAJIK_TICKET_ERROR.INVALID_SEAL);
      }

      const envelopeBytes = sealedEnvelope.toCBOR();
      const envelopeDigest = createTicketDigest(envelopeBytes, HASH_ALGORITHM_ID.SHA3_512);
      const attestationBytes = this.#finalizationAttestationBytes(
        state.snapshot,
        freshContext.roster,
        envelopeDigest,
        sealedEnvelope.seal.hash,
        [...state.proofReferences.values()],
        sealedEnvelope.seal.timestamp,
        sealedEnvelope.seal.sealedBy,
      );
      const authority = freshContext.signers.get(state.snapshot.signingPolicy.authoritySignerId)!;
      const attestationRequest = this.#attestationRequest(
        state.snapshot,
        authority,
        attestationBytes,
      );
      const attestation = await this.#signRequest(attestationRequest, authority, true);
      const holderProofEntry = [...state.proofReferences.entries()].find(([, entry]) => entry.role === "holder");
      const proofs: TicketProofBundle = Object.freeze({
        signatureEnvelope: Object.freeze({
          provider: "@majikah/majik-signature",
          version: 2,
          value: sealedEnvelope,
        }),
        envelopeSeal: Object.freeze({
          provider: "@majikah/majik-signature",
          version: 2,
          value: sealedEnvelope.seal,
        }),
        signerProofs: Object.freeze([...state.proofReferences.values()].sort((a, b) => compareText(a.signerId, b.signerId))),
        ...(holderProofEntry
          ? {
              holderAcceptance: Object.freeze({
                provider: "@majikah/majik-signature",
                version: 2,
                value: state.records.get(holderProofEntry[0])!,
              }),
            }
          : {}),
        finalizationAttestation: Object.freeze({
          provider: "@majikah/majik-signature",
          version: 2,
          value: attestation,
        }),
        finalizationAttestationSigner: Object.freeze({
          signerId: authority.identity.signerId,
          keyId: authority.identity.keyId,
          keyFingerprint: authority.identity.publicKeyFingerprint,
          algorithms: Object.freeze([...attestation.algorithms]),
        }),
      });

      validateMajikTicketV1ProofBundle(
        proofs,
        state.snapshot.expiresAt,
        state.snapshot.signingPolicy,
        state.snapshot.holderPolicy,
      );
      const data = {
        ...state.snapshot.toDocumentData(),
        proofs,
      } as FinalizedTicketData;
      const ticket = new FinalizedTicket(data, this.#profiles);
      state.consumed = true;
      state.inFlight = false;
      return ticket;
    } catch (error) {
      state.inFlight = false;
      throw error;
    }
  }

  #createPending(state: IssuanceState): PendingTicket {
    const missingSignerIds = new Set(
      [...state.context.requiredSignerIds].filter((id) => !state.records.has(id)),
    );
    if (state.context.staffRequirement.mode === "threshold") {
      const collected = state.context.staffRequirement.signerIds.filter((id) => state.records.has(id)).length;
      if (collected < state.context.staffRequirement.requiredCount) {
        for (const signerId of state.context.staffRequirement.signerIds) {
          if (!state.records.has(signerId)) missingSignerIds.add(signerId);
        }
      }
    }
    const missingIds = [...missingSignerIds].sort(compareText);
    const missingPurposes = [...new Set(missingIds.map((id) => state.context.signers.get(id)!.purpose))];
    const pending: PendingTicket = Object.freeze({
      status: "pending",
      draft: state.draft,
      collectedProofs: Object.freeze([...state.proofReferences.values()].sort((a, b) => compareText(a.signerId, b.signerId))),
      missingPurposes: Object.freeze(missingPurposes),
      missingSignerIds: Object.freeze(missingIds),
    });
    this.#states.set(pending, state);
    return pending;
  }

  #requireActive(pending: PendingTicket): IssuanceState {
    const state = this.#states.get(pending);
    if (!state || state.consumed) {
      invalid("Pending issuance handle is unknown, stale, or already consumed.", "pending", MAJIK_TICKET_ERROR.INVALID_TICKET);
    }
    return state;
  }

  async #resolveAuthorization(snapshot: MajikTicketIssuanceSnapshot): Promise<AuthorizationContext> {
    const policy = snapshot.signingPolicy;
    const resolution = await this.#rosterResolver.resolveRoster(snapshot.authorityId, policy.roster);
    if (resolution.status !== "authenticated") {
      const code = resolution.status === "stale" ? MAJIK_TICKET_ERROR.TRUST_DATA_STALE : MAJIK_TICKET_ERROR.UNTRUSTED_AUTHORITY;
      throw new TicketTrustError("Authority signer roster is not authenticated: " + resolution.reason, code);
    }
    this.#validateRosterShape(resolution.roster);
    const roster = freezeAuthorityRoster(resolution.roster);
    if (
      roster.authorityId !== snapshot.authorityId ||
      roster.version !== policy.roster.version ||
      !roster.digest.equals(policy.roster.digest)
    ) {
      throw new TicketTrustError("Authenticated roster does not match the ticket's authority, version, or digest.", MAJIK_TICKET_ERROR.UNTRUSTED_AUTHORITY);
    }
    assertCanonicalUtcTimestamp(roster.issuedAt, "authorityRoster.issuedAt");
    if (roster.expiresAt !== undefined) assertCanonicalUtcTimestamp(roster.expiresAt, "authorityRoster.expiresAt");
    if (Date.parse(roster.issuedAt) > Date.parse(snapshot.issuedAt)) {
      throw new TicketTrustError("Authority roster was issued after this ticket's frozen issue time.", MAJIK_TICKET_ERROR.TRUST_DATA_STALE);
    }
    if (roster.expiresAt !== undefined && Date.parse(roster.expiresAt) < Date.parse(snapshot.expiresAt)) {
      throw new TicketTrustError("Authority roster trust interval does not cover the ticket's full business validity.", MAJIK_TICKET_ERROR.TRUST_DATA_STALE);
    }
    const computedRosterDigest = createAuthoritySignerRosterDigest(roster);
    if (!computedRosterDigest.equals(roster.digest) || !computedRosterDigest.equals(policy.roster.digest)) {
      throw new TicketTrustError("Authority signer roster digest does not match its canonical public contents.", MAJIK_TICKET_ERROR.UNTRUSTED_AUTHORITY);
    }
    const [trustedAuthority, configuredAuthority] = await Promise.all([
      this.#trustResolver.resolveAuthority(snapshot.authorityId),
      this.#authorityProvider.resolveAuthority(snapshot.authorityId),
    ]);
    if (trustedAuthority.status !== "trusted" || !configuredAuthority) {
      throw new TicketTrustError(
        trustedAuthority.status === "stale" ? trustedAuthority.reason : "Authority public key is not independently trusted and configured.",
        trustedAuthority.status === "stale" ? MAJIK_TICKET_ERROR.TRUST_DATA_STALE : MAJIK_TICKET_ERROR.UNTRUSTED_AUTHORITY,
      );
    }
    if (
      trustedAuthority.authority.authorityId !== snapshot.authorityId ||
      configuredAuthority.authorityId !== snapshot.authorityId ||
      trustedAuthority.authority.keyId !== policy.authorityKeyId ||
      configuredAuthority.keyId !== policy.authorityKeyId ||
      trustedAuthority.authority.keyId !== configuredAuthority.keyId ||
      trustedAuthority.authority.publicKeyFingerprint !== configuredAuthority.publicKeyFingerprint ||
      !sameBytes(trustedAuthority.authority.publicKey, configuredAuthority.publicKey) ||
      !sameStringSet(trustedAuthority.authority.algorithmCapabilities, configuredAuthority.algorithmCapabilities)
    ) {
      throw new TicketTrustError("The independently trusted authority key does not match the configured authority signing provider.", MAJIK_TICKET_ERROR.UNTRUSTED_AUTHORITY);
    }

    const selectedStaff = this.#selectStaff(policy.staff, roster);
    const signers = new Map<SignerId, ResolvedSigner>();
    const authoritySigner = await this.#resolveRosterSigner(
      snapshot.authorityId,
      roster,
      policy.authoritySignerId,
      "authority",
      snapshot.authorityId,
      policy.requiredAlgorithms,
      snapshot,
    );
    if (
      authoritySigner.identity.keyId !== policy.authorityKeyId ||
      authoritySigner.identity.publicKeyFingerprint !== trustedAuthority.authority.publicKeyFingerprint
    ) {
      throw new TicketTrustError("Authority signer descriptor is not bound to the independently trusted authority key.", MAJIK_TICKET_ERROR.UNTRUSTED_AUTHORITY);
    }
    signers.set(policy.authoritySignerId, authoritySigner);

    const issuerSigner = await this.#resolveRosterSigner(
      snapshot.authorityId,
      roster,
      policy.issuerSignerId,
      "issuer",
      snapshot.issuerId,
      policy.requiredAlgorithms,
      snapshot,
    );
    if (issuerSigner.identity.keyId !== policy.issuerKeyId) {
      invalid("Issuer signer key ID does not match the frozen ticket policy.", "signingPolicy.issuerKeyId", MAJIK_TICKET_ERROR.UNAUTHORIZED_ISSUER);
    }
    signers.set(policy.issuerSignerId, issuerSigner);

    for (const signerId of selectedStaff) {
      const staff = await this.#resolveRosterSigner(
        snapshot.authorityId,
        roster,
        signerId,
        "staff",
        undefined,
        policy.requiredAlgorithms,
        snapshot,
      );
      signers.set(signerId, staff);
    }

    const requiredSignerIds = new Set<SignerId>();
    const staffRequirement: AuthorizationContext["staffRequirement"] =
      policy.staff.mode === "threshold"
        ? Object.freeze({
            mode: "threshold",
            signerIds: Object.freeze([...selectedStaff]),
            requiredCount: policy.staff.requiredCount,
          })
        : policy.staff.mode === "none"
          ? Object.freeze({ mode: "none" })
          : Object.freeze({
              mode: "all-of",
              signerIds: Object.freeze([...selectedStaff]),
            });
    if (policy.staff.mode === "explicit" || policy.staff.mode === "all-of") {
      for (const signerId of selectedStaff) requiredSignerIds.add(signerId);
    }
    const optionalSignerIds = new Set<SignerId>();
    if (snapshot.holderPolicy.mode === "bound") {
      if (!this.#holderSignerResolver) {
        if (snapshot.holderPolicy.acceptance === "required") {
          throw new ProviderUnavailableError("holder signer resolver for required bound-holder acceptance");
        }
      } else {
        const holder = await this.#holderSignerResolver.resolveHolderSigner(
          snapshot.holderPolicy.holderRef,
          snapshot.holderPolicy.publicKeyFingerprint,
        );
        if (holder) {
          const providerHolder = await this.#signerProvider.resolveSigner(holder.signerId);
          if (
            holder.role !== "holder" ||
            holder.publicKeyFingerprint !== snapshot.holderPolicy.publicKeyFingerprint ||
            !providerHolder ||
            !sameIdentity(holder, providerHolder)
          ) {
            invalid("Bound-holder descriptor does not match the ticket's holder fingerprint and signer provider.", "holderPolicy", MAJIK_TICKET_ERROR.SIGNER_POLICY_NOT_SATISFIED);
          }
          const holderIdentity = freezeSignerIdentity(holder);
          const holderExpected = validateIdentityDescriptor(holderIdentity, "holder", policy.requiredAlgorithms);
          if ([...signers.values()].some((entry) =>
            entry.identity.signerId === holder.signerId ||
            entry.identity.keyId === holder.keyId ||
            entry.identity.publicKeyFingerprint === holder.publicKeyFingerprint
          )) {
            invalid("Bound holder must use a distinct signer identity and key from every authority, issuer, and staff role.", "holderPolicy", MAJIK_TICKET_ERROR.SIGNER_POLICY_NOT_SATISFIED);
          }
          signers.set(holder.signerId, Object.freeze({
            identity: holderIdentity,
            expected: holderExpected,
            purpose: "holder-acceptance",
            required: snapshot.holderPolicy.acceptance === "required",
          }));
          if (snapshot.holderPolicy.acceptance === "required") requiredSignerIds.add(holder.signerId);
          else optionalSignerIds.add(holder.signerId);
        } else if (snapshot.holderPolicy.acceptance === "required") {
          throw new TicketTrustError("Required bound-holder signer could not be resolved.", MAJIK_TICKET_ERROR.SIGNER_POLICY_NOT_SATISFIED);
        }
      }
    }

    this.#assertDistinctSigners([...signers.values()]);
    return Object.freeze({
      roster,
      authority: Object.freeze({
        authorityId: configuredAuthority.authorityId,
        keyId: configuredAuthority.keyId,
        publicKeyFingerprint: configuredAuthority.publicKeyFingerprint,
        publicKey: Uint8Array.from(configuredAuthority.publicKey),
        algorithmCapabilities: Object.freeze([...configuredAuthority.algorithmCapabilities]),
      }),
      signers,
      requiredSignerIds,
      staffRequirement,
      optionalSignerIds,
    });
  }

  async #resolveRosterSigner(
    authorityId: AuthorityId,
    roster: AuthoritySignerRosterSnapshot,
    signerId: SignerId,
    role: TicketSignerRole,
    principalId: AuthorityId | string | undefined,
    algorithms: readonly KeyId[],
    snapshot: MajikTicketIssuanceSnapshot,
  ): Promise<ResolvedSigner> {
    const manifestIdentity = roster.signers.find((entry) => entry.signerId === signerId);
    if (!manifestIdentity) {
      throw new TicketTrustError("Required signer is absent from the authenticated authority roster: " + signerId, MAJIK_TICKET_ERROR.UNAUTHORIZED_ISSUER);
    }
    if (manifestIdentity.role !== role || (principalId !== undefined && manifestIdentity.principalId !== principalId)) {
      throw new TicketTrustError("Authority roster does not authorize the requested signer role or principal.", MAJIK_TICKET_ERROR.UNAUTHORIZED_ISSUER);
    }
    const trust = await this.#trustResolver.resolveSigner(authorityId, signerId);
    if (trust.status !== "trusted") {
      throw new TicketTrustError(
        "Signer is not trusted under the current authority roster: " + trust.reason,
        trust.status === "stale" ? MAJIK_TICKET_ERROR.TRUST_DATA_STALE : MAJIK_TICKET_ERROR.UNAUTHORIZED_ISSUER,
      );
    }
    const providerIdentity = await this.#signerProvider.resolveSigner(signerId);
    if (
      !providerIdentity ||
      !sameIdentity(manifestIdentity, trust.signer) ||
      !sameIdentity(manifestIdentity, providerIdentity)
    ) {
      throw new TicketTrustError("Manifest, trust resolver, and signing provider return different public signer descriptors.", MAJIK_TICKET_ERROR.UNAUTHORIZED_ISSUER);
    }
    const expected = validateIdentityDescriptor(manifestIdentity, role, algorithms);
    if (manifestIdentity.notBefore !== undefined) {
      assertCanonicalUtcTimestamp(manifestIdentity.notBefore, "roster.signer.notBefore");
      if (Date.parse(manifestIdentity.notBefore) > Date.parse(snapshot.issuedAt)) {
        throw new TicketTrustError("Signer key is not active at the ticket issue time.", MAJIK_TICKET_ERROR.TRUST_DATA_STALE);
      }
    }
    if (manifestIdentity.expiresAt !== undefined) {
      assertCanonicalUtcTimestamp(manifestIdentity.expiresAt, "roster.signer.expiresAt");
      if (Date.parse(manifestIdentity.expiresAt) < Date.parse(snapshot.expiresAt)) {
        throw new TicketTrustError("Signer key does not remain valid through ticket expiry.", MAJIK_TICKET_ERROR.TRUST_DATA_STALE);
      }
    }
    return Object.freeze({
      identity: manifestIdentity,
      expected,
      purpose: purposeForRole(role),
      required: true,
    });
  }

  #selectStaff(
    staff: TicketSigningPolicy["staff"],
    roster: AuthoritySignerRosterSnapshot,
  ): SignerId[] {
    if (staff.mode === "none") return [];
    let candidates: SignerId[];
    if (staff.mode === "explicit") {
      candidates = [...staff.requiredSignerIds];
    } else {
      if (staff.rosterVersion !== roster.version) {
        throw new TicketTrustError("Staff policy references a different authority roster version.", MAJIK_TICKET_ERROR.TRUST_DATA_STALE);
      }
      const group = roster.groups.find((entry) => entry.groupId === staff.groupId);
      if (!group) {
        throw new TicketTrustError("Required staff signer group is not present in the authenticated roster.", MAJIK_TICKET_ERROR.SIGNER_POLICY_NOT_SATISFIED);
      }
      candidates = [...group.signerIds].sort(compareText);
      if (staff.mode === "threshold" && candidates.length < staff.requiredCount) {
        invalid("Authenticated staff group cannot satisfy the configured signature threshold.", "signingPolicy.staff", MAJIK_TICKET_ERROR.SIGNER_POLICY_NOT_SATISFIED);
      }
    }
    if (candidates.length === 0) {
      invalid("An all-of staff group cannot be empty.", "signingPolicy.staff", MAJIK_TICKET_ERROR.SIGNER_POLICY_NOT_SATISFIED);
    }
    if (new Set(candidates).size !== candidates.length) {
      invalid("A staff policy cannot count a signer more than once.", "signingPolicy.staff", MAJIK_TICKET_ERROR.SIGNER_POLICY_NOT_SATISFIED);
    }
    return candidates.sort(compareText);
  }

  #validateRosterShape(roster: AuthoritySignerRosterSnapshot): void {
    if (!roster || typeof roster !== "object") {
      invalid("Authenticated authority roster is malformed.", "authorityRoster");
    }
    if (
      !Array.isArray(roster.signers) ||
      roster.signers.length < 2 ||
      roster.signers.length > 128 ||
      !Array.isArray(roster.groups) ||
      roster.groups.length > 64
    ) {
      invalid("Authenticated authority roster exceeds supported signer or group limits.", "authorityRoster", MAJIK_TICKET_ERROR.INPUT_LIMIT_EXCEEDED);
    }
    const signerIds = new Set<string>();
    const keyIds = new Set<string>();
    const fingerprints = new Set<string>();
    if (
      typeof roster.version !== "string" || roster.version.length === 0 || roster.version.length > 128 ||
      !Array.isArray(roster.signers) || !Array.isArray(roster.groups)
    ) {
      invalid("Authenticated authority roster version and collections must be bounded.", "authorityRoster");
    }
    for (const signer of roster.signers) {
      if (!signer || typeof signer !== "object") {
        invalid("Authenticated signer descriptors must be objects.", "authorityRoster.signers");
      }
      if (signer.role !== "authority" && signer.role !== "issuer" && signer.role !== "staff") {
        invalid("Authority rosters may contain only authority, issuer, and staff signer identities.", "authorityRoster.signers", MAJIK_TICKET_ERROR.SIGNER_POLICY_NOT_SATISFIED);
      }
      if (
        signerIds.has(signer.signerId) ||
        keyIds.has(signer.keyId) ||
        fingerprints.has(signer.publicKeyFingerprint)
      ) {
        invalid("An authenticated roster cannot alias signer IDs, key IDs, or public-key fingerprints.", "authorityRoster.signers", MAJIK_TICKET_ERROR.SIGNER_POLICY_NOT_SATISFIED);
      }
      signerIds.add(signer.signerId);
      keyIds.add(signer.keyId);
      fingerprints.add(signer.publicKeyFingerprint);
      validateIdentityDescriptor(signer, signer.role, []);
      if (signer.notBefore !== undefined) assertCanonicalUtcTimestamp(signer.notBefore, "authorityRoster.signer.notBefore");
      if (signer.expiresAt !== undefined) assertCanonicalUtcTimestamp(signer.expiresAt, "authorityRoster.signer.expiresAt");
    }
    const groups = new Set<string>();
    for (const group of roster.groups) {
      if (!group || typeof group !== "object") {
        invalid("Authenticated signer groups must be objects.", "authorityRoster.groups");
      }
      if (!group.groupId || group.groupId.length > 128 || groups.has(group.groupId) || !Array.isArray(group.signerIds) || group.signerIds.length > 128) {
        invalid("Authenticated signer groups are malformed or duplicated.", "authorityRoster.groups");
      }
      groups.add(group.groupId);
      const members = new Set<string>();
      for (const signerId of group.signerIds) {
        const signer = roster.signers.find((entry) => entry.signerId === signerId);
        if (!signer || signer.role !== "staff" || members.has(signerId)) {
          invalid("Signer groups may contain only unique rostered staff signers.", "authorityRoster.groups", MAJIK_TICKET_ERROR.SIGNER_POLICY_NOT_SATISFIED);
        }
        members.add(signerId);
      }
    }
  }

  #assertDistinctSigners(signers: readonly ResolvedSigner[]): void {
    const signerIds = new Set<string>();
    const keyIds = new Set<string>();
    const fingerprints = new Set<string>();
    for (const signer of signers) {
      const identity = signer.identity;
      if (
        signerIds.has(identity.signerId) ||
        keyIds.has(identity.keyId) ||
        fingerprints.has(identity.publicKeyFingerprint)
      ) {
        invalid("One signer identity, authority key ID, or public-key fingerprint cannot satisfy multiple roles.", "signingPolicy", MAJIK_TICKET_ERROR.SIGNER_POLICY_NOT_SATISFIED);
      }
      signerIds.add(identity.signerId);
      keyIds.add(identity.keyId);
      fingerprints.add(identity.publicKeyFingerprint);
    }
  }

  #assertAuthorizationUnchanged(previous: AuthorizationContext, current: AuthorizationContext): void {
    if (
      previous.roster.version !== current.roster.version ||
      !previous.roster.digest.equals(current.roster.digest) ||
      previous.signers.size !== current.signers.size ||
      previous.authority.publicKeyFingerprint !== current.authority.publicKeyFingerprint ||
      previous.authority.keyId !== current.authority.keyId ||
      !sameBytes(previous.authority.publicKey, current.authority.publicKey) ||
      !sameStringSet(previous.authority.algorithmCapabilities, current.authority.algorithmCapabilities)
    ) {
      throw new TicketTrustError("Authority roster or signer configuration changed during issuance.", MAJIK_TICKET_ERROR.TRUST_DATA_STALE);
    }
    for (const [signerId, signer] of previous.signers) {
      const currentSigner = current.signers.get(signerId);
      if (!currentSigner || !sameIdentity(signer.identity, currentSigner.identity)) {
        throw new TicketTrustError("A signer public identity changed before finalization.", MAJIK_TICKET_ERROR.TRUST_DATA_STALE);
      }
    }
  }

  #currentTimestamp(snapshot: MajikTicketIssuanceSnapshot): string {
    const now = this.#clock.now();
    if (!(now instanceof Date) || !Number.isFinite(now.getTime())) {
      throw new TypeError("ClockProvider.now() must return a valid Date.");
    }
    if (now.getTime() < Date.parse(snapshot.issuedAt)) {
      throw new TicketTrustError("Issuance clock moved before the frozen issuedAt value.", MAJIK_TICKET_ERROR.TRUST_DATA_STALE);
    }
    if (now.getTime() >= Date.parse(snapshot.expiresAt)) {
      throw new MajikTicketValidationError("Ticket business validity has expired; no further signatures may be collected.", "validity.expiresAt", MAJIK_TICKET_ERROR.TICKET_EXPIRED);
    }
    return now.toISOString();
  }

  async #sign(
    snapshot: MajikTicketIssuanceSnapshot,
    signer: ResolvedSigner,
    purpose: TicketIssuanceSignaturePurpose,
    authorityOperation: boolean,
    policyHash?: MajikHash,
  ): Promise<MajikSignatureRecordV2> {
    const transcript = snapshot.createSignatureTranscript(purpose, signer.identity);
    const request = transcript.toSignatureRequest(
      snapshot.expiresAt,
      policyHash,
      this.#currentTimestamp(snapshot),
    );
    return this.#signRequest(request, signer, authorityOperation);
  }

  async #signRequest(
    request: TicketSignatureRequest,
    signer: ResolvedSigner,
    authorityOperation: boolean,
  ): Promise<MajikSignatureRecordV2> {
    const response = authorityOperation
      ? await this.#authorityProvider.signAuthority(request)
      : await this.#signerProvider.sign(request);
    if (
      response.signerId !== signer.identity.signerId ||
      response.keyId !== signer.identity.keyId ||
      response.purpose !== request.purpose ||
      response.signedAt !== request.timestamp ||
      response.validUntil !== request.validUntil ||
      !sameStringSet(response.algorithms, request.requiredAlgorithms)
    ) {
      invalid("Signer provider response does not match the frozen signature request.", "signatureResponse", MAJIK_TICKET_ERROR.INVALID_SIGNATURE);
    }
    const artifact = response.evidence as { provider?: unknown; version?: unknown; value?: unknown } | null;
    if (!artifact || artifact.provider !== "@majikah/majik-signature" || artifact.version !== 2) {
      invalid("Signer provider did not return a Majik Signature V2 artifact.", "signatureResponse.evidence", MAJIK_TICKET_ERROR.INVALID_SIGNATURE);
    }
    const record = artifact.value instanceof MajikSignatureRecordV2
      ? artifact.value
      : MajikSignatureRecordV2.fromJSON(artifact.value);
    await this.#verifyRecord(record, request, signer);
    return record;
  }

  async #verifyRecord(
    record: MajikSignatureRecordV2,
    request: TicketSignatureRequest,
    signer: ResolvedSigner,
  ): Promise<void> {
    if (
      record.signerId !== signer.identity.publicKeyFingerprint ||
      record.contentType !== majikTicketSignatureContentType(request.purpose) ||
      record.validUntil !== request.validUntil ||
      record.timestamp !== request.timestamp ||
      !sameStringSet(record.algorithms, request.requiredAlgorithms) ||
      record.contentHash.alg !== HASH_ALGORITHM_ID.SHA3_512
    ) {
      invalid("Signature record identity, purpose, algorithm set, hash, timestamp, or expiry does not match policy.", "signatureRecord", MAJIK_TICKET_ERROR.INVALID_SIGNATURE);
    }
    const verification = await MajikSignatureRecordV2.verify(
      request.payload,
      record,
      signer.expected,
      {
        requiredAlgorithms: [...request.requiredAlgorithms],
        now: this.#clock.now(),
      },
    );
    if (!verification.valid) {
      invalid(verification.reason ?? "Majik Signature V2 cryptographic verification failed.", "signatureRecord", MAJIK_TICKET_ERROR.INVALID_SIGNATURE);
    }
  }

  #proofReference(
    signer: ResolvedSigner,
    purpose: Exclude<TicketSignaturePurpose, "finalization-attestation">,
  ): TicketSignerProofReference {
    return Object.freeze({
      signerId: signer.identity.signerId,
      keyId: signer.identity.keyId,
      keyFingerprint: signer.identity.publicKeyFingerprint as AuthorityKeyFingerprint,
      role: signer.identity.role,
      purpose,
      algorithms: Object.freeze([...signer.expected.keys.map((entry) => entry.id)].sort(compareText)),
    });
  }

  #attestationRequest(
    snapshot: MajikTicketIssuanceSnapshot,
    authority: ResolvedSigner,
    payload: Uint8Array,
  ): TicketSignatureRequest {
    return Object.freeze({
      signerId: authority.identity.signerId,
      keyId: authority.identity.keyId,
      purpose: "finalization-attestation",
      payload: Uint8Array.from(payload),
      requiredAlgorithms: Object.freeze([...snapshot.signingPolicy.requiredAlgorithms].sort(compareText)),
      validUntil: snapshot.expiresAt,
      timestamp: this.#currentTimestamp(snapshot),
    });
  }

  #finalizationAttestationBytes(
    snapshot: MajikTicketIssuanceSnapshot,
    roster: AuthoritySignerRosterSnapshot,
    envelopeDigest: MajikHash,
    sealDigest: MajikHash,
    references: readonly TicketSignerProofReference[],
    sealTimestamp: string,
    sealedBy: string,
  ): Uint8Array {
    const proofValues = [...references]
      .sort((a, b) => compareText(a.signerId, b.signerId))
      .map((entry) => new Map<number, DeterministicCborValue>([
        [0, entry.signerId],
        [1, entry.keyId],
        [2, entry.keyFingerprint],
        [3, entry.role],
        [4, entry.purpose],
        [5, [...entry.algorithms].sort(compareText)],
      ]));
    const body = encodeDeterministicCbor(new Map<number, DeterministicCborValue>([
      [0, "MJKTIX-FINALIZATION-ATTESTATION"],
      [1, 1],
      [2, 1],
      [3, 1],
      [4, snapshot.ticketId],
      [5, digestToCbor(snapshot.payloadDigest)],
      [6, digestToCbor(envelopeDigest)],
      [7, digestToCbor(sealDigest)],
      [8, snapshot.authorityId],
      [9, snapshot.issuerId],
      [10, roster.version],
      [11, digestToCbor(roster.digest)],
      [12, [...snapshot.signingPolicy.requiredAlgorithms].sort(compareText)],
      [13, proofValues],
      [14, snapshot.expiresAt],
      [15, sealTimestamp],
      [16, sealedBy],
    ]));
    const domain = new TextEncoder().encode("MajikTicket/MJKTIX/V1/finalization-attestation\0");
    return concatBytes(domain, body);
  }
}
