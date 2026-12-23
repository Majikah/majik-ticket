import {
  HASH_ALGORITHM_ID,
  MajikHash,
  MajikSignatureEnvelopeV2,
  MajikSignatureRecordV2,
} from "@majikah/majik-signature";
import type {
  MajikHashJSON,
  MajikSignatureV2JSON,
  MultiSigEnvelopeV2JSON,
} from "@majikah/majik-signature";
import type { KeyId } from "@majikah/majik-key";
import {
  MajikTicketValidationError,
  MAJIK_TICKET_ERROR,
} from "../../errors/errors.js";
import {
  parseAuthorityId,
  parseAuthorityKeyId,
  parseEventId,
  parseIssuerId,
  parseMajikKeyFingerprint,
  parseSignerId,
  parseTicketId,
} from "../../identity/ids.js";
import type {
  AuthorityContextReference,
  TicketDocumentData,
  TicketExtension,
  TicketMetadataJSON,
  TicketSupersessionReference,
} from "../../domain/types.js";
import type {
  TicketHolderPolicy,
  TicketSigningPolicy,
  TicketSignerRole,
} from "../../domain/policy.js";
import type { TicketUsagePolicy, TicketValidity } from "../../domain/validity.js";
import type {
  TicketFinalizationAttestationReference,
  TicketProofBundle,
  TicketSignerProofReference,
} from "../../domain/proofs.js";
import type { TicketProfileDescriptor, TicketProfileId } from "../../domain/profiles.js";
import {
  MajikTicketDocument,
  projectTicketProfile,
} from "../../domain/ticket-document.js";
import type { TicketProfileRegistry } from "../../profiles/registry.js";
import { createDefaultTicketProfileRegistry } from "../../profiles/registry.js";
import { isPlainRecord } from "../../validation/common.js";
import { validateTicketDocumentData } from "../../validation/ticket.js";
import { snapshotJsonValue } from "../../validation/strict-json.js";
import {
  buildCanonicalTicketPayloadBytes,
  validateMajikTicketV1ProofBundle,
} from "./wire.js";
import {
  parseTicketMetadataJSON,
  serializeTicketMetadataJSON,
} from "./metadata-codec.js";

type JsonRecord = Record<string, unknown>;

type TicketSigningPolicyJSON = Omit<TicketSigningPolicy, "roster"> & {
  readonly roster: { readonly version: string; readonly digest: MajikHashJSON };
};

type AuthorityContextJSON = Omit<AuthorityContextReference, "digest"> & {
  readonly digest?: MajikHashJSON;
};

type TicketSupersessionJSON = Omit<TicketSupersessionReference, "documentDigest"> & {
  readonly documentDigest: MajikHashJSON;
};

/** JSON-compatible view of the authenticated MJKTIX V1 ticket payload. */
export interface TicketPayloadV1JSON
  extends Omit<
    TicketDocumentData,
    | "format"
    | "protocolVersion"
    | "proofs"
    | "metadata"
    | "extensions"
    | "signingPolicy"
    | "authorityContext"
    | "supersedes"
  > {
  readonly extensions?: readonly TicketExtension[];
  readonly signingPolicy: TicketSigningPolicyJSON;
  readonly authorityContext?: AuthorityContextJSON;
  readonly supersedes?: TicketSupersessionJSON;
}

/** JSON proof shape mirrors the normative V1 proof map; redundant projections are derived. */
export interface TicketProofBundleV1JSON {
  readonly signatureEnvelope: MultiSigEnvelopeV2JSON;
  readonly signerProofs: readonly TicketSignerProofReference[];
  readonly finalizationAttestation: MajikSignatureV2JSON;
  readonly finalizationAttestationSigner: TicketFinalizationAttestationReference;
}

/** Secondary JSON authoring/inspection representation of an MJKTIX V1 document. */
export interface MajikTicketV1JSON {
  readonly format: "MJKTIX";
  readonly protocolVersion: 1;
  readonly containerVersion: 1;
  readonly payload: TicketPayloadV1JSON;
  readonly proofs?: TicketProofBundleV1JSON;
  readonly metadata?: TicketMetadataJSON;
}

function invalid(field: string, message: string, cause?: unknown): never {
  throw new MajikTicketValidationError(
    message,
    field,
    MAJIK_TICKET_ERROR.INVALID_JSON,
    cause,
  );
}

function record(value: unknown, field: string): JsonRecord {
  if (!isPlainRecord(value)) invalid(field, field + " must be a plain JSON object.");
  return value;
}

function exactKeys(
  value: JsonRecord,
  required: readonly string[],
  optional: readonly string[],
  field: string,
): void {
  const allowed = new Set([...required, ...optional]);
  for (const key of Object.keys(value)) {
    if (!allowed.has(key)) invalid(field + "." + key, "Unexpected JSON field.");
  }
  for (const key of required) {
    if (!Object.prototype.hasOwnProperty.call(value, key)) {
      invalid(field + "." + key, "Required JSON field is missing.");
    }
  }
}

function text(value: unknown, field: string, maximum = 4096): string {
  if (
    typeof value !== "string" ||
    value.length === 0 ||
    value.length > maximum ||
    value.trim() !== value ||
    /[\u0000-\u001f\u007f]/.test(value)
  ) {
    invalid(field, field + " must be a non-empty bounded string.");
  }
  return value;
}

function integer(value: unknown, field: string, minimum = 0): number {
  if (typeof value !== "number" || !Number.isSafeInteger(value) || value < minimum) {
    invalid(field, field + " must be a safe integer greater than or equal to " + minimum + ".");
  }
  return value;
}

function array(value: unknown, field: string, maximum: number): unknown[] {
  if (!Array.isArray(value) || value.length > maximum) {
    invalid(field, field + " must be an array with at most " + maximum + " entries.");
  }
  return value;
}

function parseDigest(value: unknown, field: string): MajikHash {
  try {
    const digest = MajikHash.fromJSON(value);
    if (digest.alg !== HASH_ALGORITHM_ID.SHA3_512) {
      invalid(field, field + " must use hash:sha3-512.");
    }
    return digest;
  } catch (cause) {
    if (cause instanceof MajikTicketValidationError) throw cause;
    invalid(field, field + " must use canonical MajikHash JSON.", cause);
  }
}

function parseProfile(value: unknown, field: string): TicketProfileDescriptor {
  const item = record(value, field);
  exactKeys(item, ["id", "version"], ["critical"], field);
  const id = text(item.id, field + ".id", 256) as TicketProfileId;
  const version = integer(item.version, field + ".version", 1);
  const critical = item.critical === undefined ? true : item.critical;
  if (typeof critical !== "boolean") invalid(field + ".critical", "critical must be a boolean.");
  return { id, version, critical };
}

function timestamp(value: unknown, field: string): string {
  const result = text(value, field, 24);
  if (!/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}\.\d{3}Z$/.test(result)) {
    invalid(field, field + " must use canonical UTC ISO 8601 with exactly three millisecond digits.");
  }
  const instant = Date.parse(result);
  if (!Number.isFinite(instant) || new Date(instant).toISOString() !== result) {
    invalid(field, field + " must be a valid canonical UTC timestamp.");
  }
  return result;
}

function parseValidity(value: unknown): TicketValidity {
  const item = record(value, "payload.validity");
  exactKeys(item, ["issuedAt", "expiresAt"], ["notBefore"], "payload.validity");
  return {
    issuedAt: timestamp(item.issuedAt, "payload.validity.issuedAt"),
    ...(item.notBefore !== undefined
      ? { notBefore: timestamp(item.notBefore, "payload.validity.notBefore") }
      : {}),
    expiresAt: timestamp(item.expiresAt, "payload.validity.expiresAt"),
  };
}

function parseUsage(value: unknown): TicketUsagePolicy {
  const item = record(value, "payload.usage");
  const mode = text(item.mode, "payload.usage.mode", 32);
  if (mode === "single" || mode === "unlimited") {
    exactKeys(item, ["mode"], [], "payload.usage");
    return { mode };
  }
  if (mode === "limited") {
    exactKeys(item, ["mode", "maxRedemptions"], [], "payload.usage");
    return { mode, maxRedemptions: integer(item.maxRedemptions, "payload.usage.maxRedemptions", 1) };
  }
  invalid("payload.usage.mode", "Unknown ticket usage mode.");
}

function sortedTexts(value: unknown, field: string, maximum: number): string[] {
  const values = array(value, field, maximum).map((entry, index) =>
    text(entry, field + "[" + index + "]", 128),
  );
  const sorted = [...values].sort(compareUtf8);
  if (new Set(sorted).size !== sorted.length) invalid(field, field + " must not contain duplicates.");
  return sorted;
}

function parseSigningPolicy(value: unknown): TicketSigningPolicy {
  const item = record(value, "payload.signingPolicy");
  exactKeys(
    item,
    ["authoritySignerId", "issuerSignerId", "authorityKeyId", "issuerKeyId", "roster", "requiredAlgorithms", "staff"],
    [],
    "payload.signingPolicy",
  );
  const roster = record(item.roster, "payload.signingPolicy.roster");
  exactKeys(roster, ["version", "digest"], [], "payload.signingPolicy.roster");
  const staffValue = record(item.staff, "payload.signingPolicy.staff");
  const mode = text(staffValue.mode, "payload.signingPolicy.staff.mode", 32);
  let staff: TicketSigningPolicy["staff"];
  if (mode === "none") {
    exactKeys(staffValue, ["mode"], [], "payload.signingPolicy.staff");
    staff = { mode: "none" };
  } else if (mode === "explicit") {
    exactKeys(staffValue, ["mode", "requiredSignerIds"], [], "payload.signingPolicy.staff");
    staff = {
      mode: "explicit",
      requiredSignerIds: sortedTexts(
        staffValue.requiredSignerIds,
        "payload.signingPolicy.staff.requiredSignerIds",
        128,
      ).map((value) => parseSignerId(value)),
    };
  } else if (mode === "all-of") {
    exactKeys(staffValue, ["mode", "groupId", "rosterVersion"], [], "payload.signingPolicy.staff");
    staff = {
      mode: "all-of",
      groupId: text(staffValue.groupId, "payload.signingPolicy.staff.groupId", 128),
      rosterVersion: text(staffValue.rosterVersion, "payload.signingPolicy.staff.rosterVersion", 128),
    };
  } else if (mode === "threshold") {
    exactKeys(staffValue, ["mode", "groupId", "rosterVersion", "requiredCount"], [], "payload.signingPolicy.staff");
    staff = {
      mode: "threshold",
      groupId: text(staffValue.groupId, "payload.signingPolicy.staff.groupId", 128),
      rosterVersion: text(staffValue.rosterVersion, "payload.signingPolicy.staff.rosterVersion", 128),
      requiredCount: integer(staffValue.requiredCount, "payload.signingPolicy.staff.requiredCount", 1),
    };
  } else {
    invalid("payload.signingPolicy.staff.mode", "Unknown staff policy mode.");
  }

  return {
    authoritySignerId: parseSignerId(item.authoritySignerId),
    issuerSignerId: parseSignerId(item.issuerSignerId),
    authorityKeyId: parseAuthorityKeyId(item.authorityKeyId),
    issuerKeyId: parseAuthorityKeyId(item.issuerKeyId),
    roster: {
      version: text(roster.version, "payload.signingPolicy.roster.version", 128),
      digest: parseDigest(roster.digest, "payload.signingPolicy.roster.digest"),
    },
    requiredAlgorithms: sortedTexts(item.requiredAlgorithms, "payload.signingPolicy.requiredAlgorithms", 8) as KeyId[],
    staff,
  };
}

function parseHolderPolicy(value: unknown): TicketHolderPolicy {
  const item = record(value, "payload.holderPolicy");
  const mode = text(item.mode, "payload.holderPolicy.mode", 32);
  if (mode === "bearer") {
    exactKeys(item, ["mode", "acceptance"], [], "payload.holderPolicy");
    if (item.acceptance !== "none") invalid("payload.holderPolicy.acceptance", "Bearer tickets must use acceptance=none.");
    return { mode, acceptance: "none" };
  }
  if (mode === "bound") {
    exactKeys(item, ["mode", "acceptance", "holderRef", "publicKeyFingerprint"], [], "payload.holderPolicy");
    if (item.acceptance !== "optional" && item.acceptance !== "required") {
      invalid("payload.holderPolicy.acceptance", "Bound holder acceptance must be optional or required.");
    }
    return {
      mode,
      acceptance: item.acceptance,
      holderRef: text(item.holderRef, "payload.holderPolicy.holderRef", 1024),
      publicKeyFingerprint: parseMajikKeyFingerprint(item.publicKeyFingerprint, "payload.holderPolicy.publicKeyFingerprint"),
    };
  }
  invalid("payload.holderPolicy.mode", "Unknown holder policy mode.");
}

function parseExtension(value: unknown, index: number): TicketExtension {
  const field = "payload.extensions[" + index + "]";
  const item = record(value, field);
  exactKeys(item, ["namespace", "name", "critical", "value"], ["version"], field);
  if (typeof item.critical !== "boolean") invalid(field + ".critical", "critical must be a boolean.");
  return {
    namespace: text(item.namespace, field + ".namespace", 128),
    name: text(item.name, field + ".name", 128),
    critical: item.critical,
    version: item.version === undefined
      ? 1
      : integer(item.version, field + ".version", 1),
    value: item.value as TicketExtension["value"],
  };
}

function parseTransferPolicy(value: unknown): TicketDocumentData["transferPolicy"] {
  const item = record(value, "payload.transferPolicy");
  const mode = text(item.mode, "payload.transferPolicy.mode", 32);
  if (mode === "non-transferable") {
    exactKeys(item, ["mode"], [], "payload.transferPolicy");
    return { mode };
  }
  if (mode === "transferable") {
    exactKeys(item, ["mode", "requiresHolderAcceptance"], ["maxTransfers"], "payload.transferPolicy");
    if (typeof item.requiresHolderAcceptance !== "boolean") {
      invalid("payload.transferPolicy.requiresHolderAcceptance", "requiresHolderAcceptance must be a boolean.");
    }
    return {
      mode,
      requiresHolderAcceptance: item.requiresHolderAcceptance,
      ...(item.maxTransfers !== undefined
        ? { maxTransfers: integer(item.maxTransfers, "payload.transferPolicy.maxTransfers", 1) }
        : {}),
    };
  }
  invalid("payload.transferPolicy.mode", "Unknown transfer policy mode.");
}

function parseAuthorityContext(value: unknown): AuthorityContextReference {
  const item = record(value, "payload.authorityContext");
  exactKeys(item, ["authorityId", "profile", "revision"], ["digest"], "payload.authorityContext");
  return {
    authorityId: parseAuthorityId(item.authorityId),
    profile: parseProfile(item.profile, "payload.authorityContext.profile"),
    revision: integer(item.revision, "payload.authorityContext.revision", 1),
    ...(item.digest !== undefined
      ? { digest: parseDigest(item.digest, "payload.authorityContext.digest") }
      : {}),
  };
}

function parseSupersedes(value: unknown): TicketSupersessionReference {
  const item = record(value, "payload.supersedes");
  exactKeys(item, ["ticketId", "documentDigest"], ["reason"], "payload.supersedes");
  return {
    ticketId: parseTicketId(item.ticketId),
    documentDigest: parseDigest(item.documentDigest, "payload.supersedes.documentDigest"),
    ...(item.reason !== undefined
      ? { reason: text(item.reason, "payload.supersedes.reason", 512) }
      : {}),
  };
}

function parsePayload(value: unknown): Omit<TicketDocumentData, "format" | "protocolVersion" | "proofs" | "metadata"> {
  const item = record(value, "payload");
  exactKeys(
    item,
    ["ticketId", "authorityId", "issuerId", "profile", "validity", "usage", "signingPolicy", "holderPolicy", "profileData", "transferPolicy"],
    ["extensions", "authorityContext", "supersedes"],
    "payload",
  );
  const profile = parseProfile(item.profile, "payload.profile");
  const profileDataInput = record(item.profileData, "payload.profileData");
  const profileData = { ...profileDataInput };
  if (profile.id === "event-entry") {
    profileData.eventId = parseEventId(profileData.eventId);
  }
  const extensions = (item.extensions === undefined ? [] : array(item.extensions, "payload.extensions", 64))
    .map((entry, index) => parseExtension(entry, index))
    .sort((left, right) => compareUtf8(left.namespace, right.namespace) || compareUtf8(left.name, right.name));

  return {
    ticketId: parseTicketId(item.ticketId),
    authorityId: parseAuthorityId(item.authorityId),
    issuerId: parseIssuerId(item.issuerId),
    profile,
    profileData: profileData as TicketDocumentData["profileData"],
    validity: parseValidity(item.validity),
    usage: parseUsage(item.usage),
    signingPolicy: parseSigningPolicy(item.signingPolicy),
    holderPolicy: parseHolderPolicy(item.holderPolicy),
    extensions,
    transferPolicy: parseTransferPolicy(item.transferPolicy),
    ...(item.authorityContext !== undefined ? { authorityContext: parseAuthorityContext(item.authorityContext) } : {}),
    ...(item.supersedes !== undefined ? { supersedes: parseSupersedes(item.supersedes) } : {}),
  };
}

function parseSignerProof(value: unknown, index: number): TicketSignerProofReference {
  const field = "proofs.signerProofs[" + index + "]";
  const item = record(value, field);
  exactKeys(item, ["signerId", "keyId", "keyFingerprint", "role", "purpose", "algorithms"], [], field);
  const role = text(item.role, field + ".role", 32);
  const purpose = text(item.purpose, field + ".purpose", 64);
  if (!["authority", "issuer", "staff", "holder"].includes(role)) invalid(field + ".role", "Unsupported signer role.");
  if (!["ticket-authority", "ticket-issuer", "staff-cosign", "holder-acceptance"].includes(purpose)) {
    invalid(field + ".purpose", "Unsupported signer purpose.");
  }
  return {
    signerId: parseSignerId(item.signerId),
    keyId: parseAuthorityKeyId(item.keyId),
    keyFingerprint: parseMajikKeyFingerprint(item.keyFingerprint, field + ".keyFingerprint"),
    role: role as TicketSignerRole,
    purpose: purpose as TicketSignerProofReference["purpose"],
    algorithms: sortedTexts(item.algorithms, field + ".algorithms", 8) as KeyId[],
  };
}

function parseAttestationSigner(value: unknown): TicketFinalizationAttestationReference {
  const item = record(value, "proofs.finalizationAttestationSigner");
  exactKeys(item, ["signerId", "keyId", "keyFingerprint", "algorithms"], [], "proofs.finalizationAttestationSigner");
  return {
    signerId: parseSignerId(item.signerId),
    keyId: parseAuthorityKeyId(item.keyId),
    keyFingerprint: parseMajikKeyFingerprint(item.keyFingerprint, "proofs.finalizationAttestationSigner.keyFingerprint"),
    algorithms: sortedTexts(
      item.algorithms,
      "proofs.finalizationAttestationSigner.algorithms",
      8,
    ) as KeyId[],
  };
}

function parseProofs(value: unknown): TicketProofBundle {
  const item = record(value, "proofs");
  exactKeys(item, ["signatureEnvelope", "signerProofs", "finalizationAttestation", "finalizationAttestationSigner"], [], "proofs");

  let envelope: MajikSignatureEnvelopeV2;
  let attestation: MajikSignatureRecordV2;
  try {
    envelope = MajikSignatureEnvelopeV2.fromJSON(item.signatureEnvelope);
  } catch (cause) {
    invalid("proofs.signatureEnvelope", "Embedded Majik Signature V2 envelope JSON is invalid.", cause);
  }
  try {
    attestation = MajikSignatureRecordV2.fromJSON(item.finalizationAttestation);
  } catch (cause) {
    invalid("proofs.finalizationAttestation", "Finalization-attestation V2 record JSON is invalid.", cause);
  }

  const signerProofs = array(item.signerProofs, "proofs.signerProofs", 128)
    .map((entry, index) => parseSignerProof(entry, index));
  const finalizationAttestationSigner = parseAttestationSigner(item.finalizationAttestationSigner);
  if (!envelope.seal || !envelope.verifySeal().valid) {
    invalid("proofs.signatureEnvelope", "Finalized JSON tickets require an internally valid Majik Signature V2 envelope seal.");
  }
  const holderReference = signerProofs.find((reference) => reference.role === "holder");
  const holderRecord = holderReference
    ? envelope.signatures.find((entry) => entry.signerId === holderReference.keyFingerprint)
    : undefined;

  const proofs: TicketProofBundle = {
    signatureEnvelope: { provider: "@majikah/majik-signature", version: 2, value: envelope },
    envelopeSeal: { provider: "@majikah/majik-signature", version: 2, value: envelope.seal },
    signerProofs,
    ...(holderRecord
      ? { holderAcceptance: { provider: "@majikah/majik-signature" as const, version: 2, value: holderRecord } }
      : {}),
    finalizationAttestation: { provider: "@majikah/majik-signature", version: 2, value: attestation },
    finalizationAttestationSigner,
  };
  validateMajikTicketV1ProofBundle(proofs);
  return proofs;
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

/** Parse a strict JSON-compatible MJKTIX V1 object into the shared domain model. */
export function parseMajikTicketV1JSON(
  input: unknown,
  profiles: TicketProfileRegistry = createDefaultTicketProfileRegistry(),
): ReturnType<typeof projectTicketProfile> {
  const snapshot = snapshotJsonValue(input);
  const outer = record(snapshot, "document");
  exactKeys(outer, ["format", "protocolVersion", "containerVersion", "payload"], ["proofs", "metadata"], "document");
  if (outer.format !== "MJKTIX") invalid("document.format", "Input is not an MJKTIX document.");
  if (outer.protocolVersion !== 1) invalid("document.protocolVersion", "Unsupported MJKTIX JSON protocol version.");
  if (outer.containerVersion !== 1) invalid("document.containerVersion", "Unsupported MJKTIX JSON container version.");

  const payload = parsePayload(outer.payload);
  const proofs = outer.proofs !== undefined ? parseProofs(outer.proofs) : undefined;
  const metadata = outer.metadata !== undefined
    ? parseTicketMetadataJSON(record(outer.metadata, "metadata"))
    : undefined;
  const data: TicketDocumentData = {
    format: "MJKTIX",
    protocolVersion: 1,
    ...payload,
    ...(proofs !== undefined ? { proofs } : {}),
    ...(metadata !== undefined ? { metadata } : {}),
  };
  // Run through the exact V1 payload mapper so JSON input receives the same
  // canonical timestamp, UUID, profile, and size checks as binary input.
  buildCanonicalTicketPayloadBytes(data, profiles);
  validateTicketDocumentData(data, profiles, proofs !== undefined);
  return projectTicketProfile(
    new MajikTicketDocument(data, undefined, profiles, proofs !== undefined),
    profiles,
  );
}

function envelopeFromArtifact(
  artifact: TicketProofBundle["signatureEnvelope"],
): MajikSignatureEnvelopeV2 {
  if (artifact.value instanceof MajikSignatureEnvelopeV2) return artifact.value;
  if (artifact.value instanceof Uint8Array) return MajikSignatureEnvelopeV2.fromCBOR(artifact.value);
  invalid("proofs.signatureEnvelope", "Signature envelope must be a Majik Signature V2 instance or CBOR bytes.");
}

function attestationFromArtifact(
  artifact: TicketProofBundle["finalizationAttestation"],
): MajikSignatureRecordV2 {
  if (artifact.value instanceof MajikSignatureRecordV2) return artifact.value;
  if (artifact.value instanceof Uint8Array) return MajikSignatureRecordV2.fromCBOR(artifact.value);
  invalid("proofs.finalizationAttestation", "Finalization attestation must be a Majik Signature V2 record instance or CBOR bytes.");
}

/** Convert a validated domain ticket into the secondary JSON inspection shape. */
export function serializeMajikTicketV1JSON(
  data: TicketDocumentData,
  profiles: TicketProfileRegistry = createDefaultTicketProfileRegistry(),
): MajikTicketV1JSON {
  // JSON inspection must not accept values that could not be represented by V1 CBOR.
  buildCanonicalTicketPayloadBytes(data, profiles);
  validateTicketDocumentData(data, profiles, data.proofs !== undefined);
  if (data.proofs) validateMajikTicketV1ProofBundle(data.proofs);

  const payload = {
    ticketId: data.ticketId,
    authorityId: data.authorityId,
    issuerId: data.issuerId,
    profile: {
      id: data.profile.id,
      version: data.profile.version,
      critical: data.profile.critical ?? true,
    },
    validity: data.validity,
    usage: data.usage,
    signingPolicy: {
      ...data.signingPolicy,
      requiredAlgorithms: [...data.signingPolicy.requiredAlgorithms].sort(compareUtf8),
      staff: data.signingPolicy.staff.mode === "explicit"
        ? {
            ...data.signingPolicy.staff,
            requiredSignerIds: [...data.signingPolicy.staff.requiredSignerIds].sort(compareUtf8),
          }
        : data.signingPolicy.staff,
      roster: {
        version: data.signingPolicy.roster.version,
        digest: data.signingPolicy.roster.digest.toJSON(),
      },
    },
    holderPolicy: data.holderPolicy,
    profileData: data.profileData,
    extensions: [...data.extensions].sort((left, right) =>
      compareUtf8(left.namespace, right.namespace) || compareUtf8(left.name, right.name),
    ),
    transferPolicy: data.transferPolicy,
    ...(data.authorityContext !== undefined
      ? {
          authorityContext: {
            ...data.authorityContext,
            ...(data.authorityContext.digest
              ? { digest: data.authorityContext.digest.toJSON() }
              : {}),
          },
        }
      : {}),
    ...(data.supersedes !== undefined
      ? {
          supersedes: {
            ...data.supersedes,
            documentDigest: data.supersedes.documentDigest.toJSON(),
          },
        }
      : {}),
  };

  const proofs = data.proofs
    ? {
        signatureEnvelope: envelopeFromArtifact(data.proofs.signatureEnvelope).toJSON(),
        signerProofs: data.proofs.signerProofs.map((reference) => ({
          ...reference,
          algorithms: [...reference.algorithms].sort(compareUtf8),
        })),
        finalizationAttestation: attestationFromArtifact(data.proofs.finalizationAttestation).toJSON(),
        finalizationAttestationSigner: {
          ...data.proofs.finalizationAttestationSigner,
          algorithms: [...data.proofs.finalizationAttestationSigner.algorithms].sort(compareUtf8),
        },
      }
    : undefined;

  const output = {
    format: "MJKTIX" as const,
    protocolVersion: 1 as const,
    containerVersion: 1 as const,
    payload,
    ...(proofs !== undefined ? { proofs } : {}),
    ...(data.metadata !== undefined
      ? { metadata: serializeTicketMetadataJSON(data.metadata) }
      : {}),
  };
  let json: string | undefined;
  try {
    json = JSON.stringify(output);
  } catch (cause) {
    invalid("document", "Ticket could not be represented as safe JSON.", cause);
  }
  if (json === undefined) invalid("document", "Ticket could not be represented as JSON.");
  try {
    return JSON.parse(json) as MajikTicketV1JSON;
  } catch (cause) {
    invalid("document", "Ticket JSON output could not be materialized.", cause);
  }
}
