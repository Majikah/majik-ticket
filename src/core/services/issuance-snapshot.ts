import { HASH_ALGORITHM_ID, MajikHash } from "@majikah/majik-signature";
import type { KeyId } from "@majikah/majik-key";
import { encodeDeterministicCbor } from "../cbor/deterministic-cbor.js";
import type { DeterministicCborValue } from "../cbor/deterministic-cbor.js";
import { MajikTicketDraft } from "../domain/draft.js";
import type {
  TicketDocumentData,
  TicketMetadata,
  TicketSignatureRequest,
  TicketSignerIdentity,
} from "../domain/types.js";
import type { TicketProfileId } from "../domain/profiles.js";
import type { TicketSignaturePurpose, TicketSignerRole } from "../domain/policy.js";
import type { TicketId, SignerId, AuthorityKeyId } from "../identity/ids.js";
import {
  createTicketDigest,
  parseTicketDigest,
  type TicketDigest,
} from "../identity/digests.js";
import type { ClockProvider } from "../ports/clock.js";
import { SystemClockProvider } from "../ports/clock.js";
import type { TicketProfileRegistry } from "../profiles/registry.js";
import { createDefaultTicketProfileRegistry } from "../profiles/registry.js";
import { buildCanonicalTicketPayloadBytes } from "../protocol/v1/wire.js";
import { cloneTicketMetadata } from "../validation/metadata.js";
import { deepFreeze, assertCanonicalUtcTimestamp } from "../validation/common.js";

/** Purpose-bound ticket claims that can be signed before finalization. */
export type TicketIssuanceSignaturePurpose = Exclude<TicketSignaturePurpose, "finalization-attestation">;

const SIGNATURE_TRANSCRIPT_SCHEMA = "MJKTIX-SIGNATURE-TRANSCRIPT";
const SIGNATURE_TRANSCRIPT_VERSION = 1;
const SNAPSHOT_CONSTRUCTION_TOKEN = Symbol("MajikTicketIssuanceSnapshot");
const SIGNATURE_TRANSCRIPT_DOMAIN = new TextEncoder().encode(
  "MajikTicket/MJKTIX/V1/signature-transcript\0",
);

/** Public, immutable view of a purpose-bound signing transcript. */
export interface TicketSignatureTranscript {
  readonly ticketId: TicketId;
  readonly payloadDigest: TicketDigest;
  readonly purpose: TicketIssuanceSignaturePurpose;
  readonly role: TicketSignerRole;
  readonly signerId: SignerId;
  readonly keyId: AuthorityKeyId;
  readonly requiredAlgorithms: readonly KeyId[];
  toBytes(): Uint8Array;
  toSignatureRequest(validUntil?: string, policyHash?: MajikHash, timestamp?: string): TicketSignatureRequest;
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

function concatBytes(prefix: Uint8Array, payload: Uint8Array): Uint8Array {
  const output = new Uint8Array(prefix.byteLength + payload.byteLength);
  output.set(prefix, 0);
  output.set(payload, prefix.byteLength);
  return output;
}

function digestToCbor(digest: TicketDigest): DeterministicCborValue {
  const value = digest.toCBOR();
  return new Map<string, DeterministicCborValue>([
    ["alg", value.alg],
    ["hash", Uint8Array.from(value.hash)],
  ]);
}

class ImmutableTicketSignatureTranscript implements TicketSignatureTranscript {
  readonly ticketId: TicketId;
  readonly purpose: TicketIssuanceSignaturePurpose;
  readonly role: TicketSignerRole;
  readonly signerId: SignerId;
  readonly keyId: AuthorityKeyId;
  readonly requiredAlgorithms: readonly KeyId[];
  readonly #bytes: Uint8Array;
  readonly #payloadDigest: TicketDigest;

  constructor(input: {
    readonly ticketId: TicketId;
    readonly payloadDigest: TicketDigest;
    readonly purpose: TicketIssuanceSignaturePurpose;
    readonly role: TicketSignerRole;
    readonly signerId: SignerId;
    readonly keyId: AuthorityKeyId;
    readonly requiredAlgorithms: readonly KeyId[];
    readonly bytes: Uint8Array;
  }) {
    this.ticketId = input.ticketId;
    this.#payloadDigest = parseTicketDigest(input.payloadDigest.toJSON());
    this.purpose = input.purpose;
    this.role = input.role;
    this.signerId = input.signerId;
    this.keyId = input.keyId;
    this.requiredAlgorithms = Object.freeze([...input.requiredAlgorithms]);
    this.#bytes = Uint8Array.from(input.bytes);
    Object.freeze(this);
  }

  get payloadDigest(): TicketDigest {
    return parseTicketDigest(this.#payloadDigest.toJSON());
  }

  toBytes(): Uint8Array {
    return Uint8Array.from(this.#bytes);
  }

  toSignatureRequest(validUntil?: string, policyHash?: MajikHash, timestamp?: string): TicketSignatureRequest {
    if (validUntil !== undefined) assertCanonicalUtcTimestamp(validUntil, "validUntil");
    if (timestamp !== undefined) assertCanonicalUtcTimestamp(timestamp, "timestamp");
    if (policyHash !== undefined && !(policyHash instanceof MajikHash)) {
      throw new TypeError("policyHash must be a MajikHash instance.");
    }
    return Object.freeze({
      signerId: this.signerId,
      keyId: this.keyId,
      purpose: this.purpose,
      payload: this.toBytes(),
      requiredAlgorithms: this.requiredAlgorithms,
      ...(validUntil !== undefined ? { validUntil } : {}),
      ...(policyHash !== undefined ? { policyHash } : {}),
      ...(timestamp !== undefined ? { timestamp } : {}),
    });
  }
}


/**
 * Build the canonical V1 signer-purpose transcript for either issuance or
 * consumer-side verification. The immutable transcript format is shared so
 * the verifier never reimplements or weakens issuer-side domain separation.
 */
export function createTicketSignatureTranscript(
  data: TicketDocumentData,
  payloadDigest: TicketDigest,
  purpose: TicketIssuanceSignaturePurpose,
  signer?: TicketSignerIdentity,
): TicketSignatureTranscript {
  let role: TicketSignerRole;
  let signerId: SignerId;
  let keyId: AuthorityKeyId;

  if (purpose === "ticket-authority") {
    role = "authority";
    signerId = data.signingPolicy.authoritySignerId;
    keyId = data.signingPolicy.authorityKeyId;
  } else if (purpose === "ticket-issuer") {
    role = "issuer";
    signerId = data.signingPolicy.issuerSignerId;
    keyId = data.signingPolicy.issuerKeyId;
  } else if (purpose === "staff-cosign" || purpose === "holder-acceptance") {
    if (!signer) throw new TypeError("An authenticated signer descriptor is required for staff or holder transcripts.");
    role = purpose === "staff-cosign" ? "staff" : "holder";
    if (signer.role !== role) throw new TypeError("Signer role does not match the requested transcript purpose.");
    signerId = signer.signerId;
    keyId = signer.keyId;
  } else {
    throw new TypeError("Finalization attestation uses its separate transcript builder.");
  }

  const algorithms = [...data.signingPolicy.requiredAlgorithms].sort(compareUtf8);
  const encoded = encodeDeterministicCbor(new Map<number, DeterministicCborValue>([
    [0, SIGNATURE_TRANSCRIPT_SCHEMA],
    [1, SIGNATURE_TRANSCRIPT_VERSION],
    [2, 1],
    [3, 1],
    [4, data.ticketId],
    [5, digestToCbor(payloadDigest)],
    [6, purpose],
    [7, role],
    [8, signerId],
    [9, keyId],
    [10, algorithms],
  ]));

  return new ImmutableTicketSignatureTranscript({
    ticketId: data.ticketId,
    payloadDigest,
    purpose,
    role,
    signerId,
    keyId,
    requiredAlgorithms: algorithms,
    bytes: concatBytes(SIGNATURE_TRANSCRIPT_DOMAIN, encoded),
  });
}

/**
 * Immutable V1 issuance input captured before signature collection.
 *
 * The canonical payload bytes and digest are created once and reused by every
 * authority, issuer, staff, and holder transcript. Display metadata remains
 * detached from the signed claims.
 */
export class MajikTicketIssuanceSnapshot<
  P extends TicketProfileId = TicketProfileId,
  TMetadata extends TicketMetadata = TicketMetadata,
> {
  readonly #data: TicketDocumentData<P, TMetadata>;
  readonly #canonicalPayloadBytes: Uint8Array;
  readonly #payloadDigest: TicketDigest;

  /** @internal Create snapshots through MajikTicketIssuanceSnapshotFactory. */
  constructor(
    token: symbol,
    data: TicketDocumentData<P, TMetadata>,
    canonicalPayloadBytes: Uint8Array,
    payloadDigest: TicketDigest,
  ) {
    if (token !== SNAPSHOT_CONSTRUCTION_TOKEN) {
      throw new TypeError("Use MajikTicketIssuanceSnapshotFactory to create issuance snapshots.");
    }
    this.#data = deepFreeze(data) as TicketDocumentData<P, TMetadata>;
    this.#canonicalPayloadBytes = Uint8Array.from(canonicalPayloadBytes);
    this.#payloadDigest = parseTicketDigest(payloadDigest.toJSON());
    Object.freeze(this);
  }

  get ticketId(): TicketId { return this.#data.ticketId; }
  get issuedAt(): string { return this.#data.validity.issuedAt; }
  get expiresAt(): string { return this.#data.validity.expiresAt; }
  get authorityId() { return this.#data.authorityId; }
  get issuerId() { return this.#data.issuerId; }
  get signingPolicy() { return this.#data.signingPolicy; }
  get holderPolicy() { return this.#data.holderPolicy; }

  get payloadDigest(): TicketDigest {
    return parseTicketDigest(this.#payloadDigest.toJSON());
  }

  toCanonicalPayloadBytes(): Uint8Array {
    return Uint8Array.from(this.#canonicalPayloadBytes);
  }

  toDocumentData(): TicketDocumentData<P, TMetadata> {
    const { metadata, ...signedData } = this.#data;
    return (metadata === undefined
      ? { ...signedData }
      : { ...signedData, metadata: cloneTicketMetadata(metadata) }) as TicketDocumentData<P, TMetadata>;
  }

  /**
   * Construct a transcript over the one frozen canonical payload. Staff and
   * holder descriptors must come from the authenticated issuance context.
   */
  createSignatureTranscript(
    purpose: TicketIssuanceSignaturePurpose,
    signer?: TicketSignerIdentity,
  ): TicketSignatureTranscript {
    return createTicketSignatureTranscript(
      this.#data,
      this.#payloadDigest,
      purpose,
      signer,
    );
  }
}

/** Dependencies for capturing a canonical V1 issuance snapshot. */
export interface MajikTicketIssuanceSnapshotFactoryOptions {
  readonly clock?: ClockProvider;
  readonly profiles?: TicketProfileRegistry;
}

/** Captures issue time and freezes the canonical V1 claims before signing starts. */
export class MajikTicketIssuanceSnapshotFactory {
  readonly #clock: ClockProvider;
  readonly #profiles: TicketProfileRegistry;

  constructor(options: MajikTicketIssuanceSnapshotFactoryOptions = {}) {
    this.#clock = options.clock ?? new SystemClockProvider();
    this.#profiles = options.profiles ?? createDefaultTicketProfileRegistry();
  }

  create<
    P extends TicketProfileId,
    TMetadata extends TicketMetadata = TicketMetadata,
  >(
    draft: MajikTicketDraft<P, TMetadata>,
  ): MajikTicketIssuanceSnapshot<P, TMetadata> {
    if (!(draft instanceof MajikTicketDraft)) {
      throw new TypeError("A validated MajikTicketDraft is required.");
    }
    const now = this.#clock.now();
    if (!(now instanceof Date) || !Number.isFinite(now.getTime())) {
      throw new TypeError("ClockProvider.now() must return a valid Date.");
    }

    const source = draft.toSnapshot();
    if (now.getTime() < Date.parse(source.createdAt)) {
      throw new RangeError("issuedAt must not be earlier than the draft creation time.");
    }
    const data: TicketDocumentData<P, TMetadata> = {
      format: "MJKTIX",
      protocolVersion: 1,
      ticketId: source.ticketId,
      authorityId: source.authorityId,
      issuerId: source.issuerId,
      profile: source.profile,
      profileData: source.profileData,
      validity: {
        issuedAt: now.toISOString(),
        ...(source.validity.notBefore !== undefined ? { notBefore: source.validity.notBefore } : {}),
        expiresAt: source.validity.expiresAt,
      },
      usage: source.usage,
      signingPolicy: source.signingPolicy,
      holderPolicy: source.holderPolicy,
      extensions: source.extensions,
      ...(source.metadata !== undefined ? { metadata: cloneTicketMetadata(source.metadata) } : {}),
      transferPolicy: source.transferPolicy,
      ...(source.authorityContext !== undefined ? { authorityContext: source.authorityContext } : {}),
      ...(source.supersedes !== undefined ? { supersedes: source.supersedes } : {}),
    };

    const canonicalPayloadBytes = buildCanonicalTicketPayloadBytes(
      data as TicketDocumentData,
      this.#profiles,
    );
    const payloadDigest = createTicketDigest(canonicalPayloadBytes, HASH_ALGORITHM_ID.SHA3_512);
    return new MajikTicketIssuanceSnapshot(
      SNAPSHOT_CONSTRUCTION_TOKEN,
      data,
      canonicalPayloadBytes,
      payloadDigest,
    );
  }
}
