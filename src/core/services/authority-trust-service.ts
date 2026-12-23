import type { ClockProvider } from "../ports/clock.js";
import { SystemClockProvider } from "../ports/clock.js";
import type {
  AuthorityContextResolver,
  AuthorityContextResolution,
  AuthorityContextSnapshot,
} from "../ports/authority-context.js";
import type {
  AuthoritySignerRosterResolver,
  AuthoritySignerRosterResolution,
  AuthoritySignerRosterSnapshot,
} from "../ports/authority-manifest.js";
import type { AuthorityRecordSignatureVerifier } from "../ports/authority-record-crypto.js";
import type { TicketStatusResolver, TicketStatusResolution } from "../ports/ticket-status.js";
import type { AuthorityTrustResolution, SignerTrustResolution, TrustResolver, AuthorityTrustReference, TicketTrustReference, SignerAuthorizationReference } from "../ports/trust.js";
import type {
  AuthorityIssuerAuthorization,
  AuthorityManifestCheckpoint,
  AuthorityManifestPayload,
  AuthorityTrustAnchor,
  AuthorityTrustBundle,
  SignedAuthorityContextUpdate,
  SignedAuthorityManifest,
  SignedTicketStatusUpdate,
} from "../domain/authority-records.js";
import type { TicketAuthorityIdentity, TicketSignerIdentity, AuthorityContextReference } from "../domain/types.js";
import type { TicketDigest } from "../identity/digests.js";
import { assertTicketDigest } from "../identity/digests.js";
import { parseAuthorityId, parseIssuerId } from "../identity/ids.js";
import type { TicketId } from "../identity/ids.js";
import { MAJIK_TICKET_ERROR, TicketTrustError } from "../errors/errors.js";
import { assertCanonicalUtcTimestamp, assertPositiveInteger } from "../validation/common.js";
import {
  buildAuthorityKeyTransitionSigningBytes,
  buildAuthorityManifestSigningBytes,
  buildAuthorityContextUpdateSigningBytes,
  buildTicketStatusUpdateSigningBytes,
  digestSignedAuthorityContextUpdate,
  digestSignedAuthorityManifest,
  digestSignedTicketStatusUpdate,
  validateAuthorityContextUpdatePayload,
  validateAuthorityManifestPayload,
  validateTicketStatusUpdatePayload,
} from "../protocol/v1/authority-records.js";
import type { AuthorityContextFreshness } from "../domain/results.js";
import { TICKET_ISSUANCE_SCOPE } from "../domain/authority-records.js";

/** Result of validating a trust bundle against its independently provisioned root and checkpoint. */
export type AuthorityTrustBundleVerificationResult =
  | {
      readonly status: "authenticated";
      readonly authorityId: string;
      readonly manifestRevision: number;
      readonly manifestDigest: TicketDigest;
      readonly activeSigner: TicketSignerIdentity;
      readonly roster: AuthoritySignerRosterSnapshot;
      readonly manifest: AuthorityManifestPayload;
    }
  | { readonly status: "stale"; readonly reason: string }
  | { readonly status: "invalid"; readonly reason: string };

/** Offline authority trust and signed-update validation over an out-of-band root anchor. */
export class AuthorityTrustService implements AuthoritySignerRosterResolver, TicketStatusResolver, AuthorityContextResolver, TrustResolver {
  readonly #anchor: AuthorityTrustAnchor;
  readonly #bundle: AuthorityTrustBundle;
  readonly #signatureVerifier: AuthorityRecordSignatureVerifier;
  readonly #clock: ClockProvider;
  readonly #checkpoint?: AuthorityManifestCheckpoint;

  /** Configure authority validation with an out-of-band root and optional rollback checkpoint. */
  constructor(options: {
    readonly anchor: AuthorityTrustAnchor;
    readonly bundle: AuthorityTrustBundle;
    readonly signatureVerifier: AuthorityRecordSignatureVerifier;
    readonly clock?: ClockProvider;
    /** Independently stored outside the replaceable trust bundle. */
    readonly checkpoint?: AuthorityManifestCheckpoint;
  }) {
    this.#anchor = options.anchor;
    this.#bundle = options.bundle;
    this.#signatureVerifier = options.signatureVerifier;
    this.#clock = options.clock ?? new SystemClockProvider();
    this.#checkpoint = options.checkpoint;
  }

  /** Verify root pinning, every manifest transition, signed update chain, and rollback checkpoint. */
  async verifyBundle(): Promise<AuthorityTrustBundleVerificationResult> {
    try {
      const now = this.#clock.now();
      if (!(now instanceof Date) || !Number.isFinite(now.getTime())) throw new TypeError("Authority trust clock returned an invalid Date.");
      const nowMs = now.getTime();
      this.#validateAnchor();
      if (this.#bundle.schema !== "MJKTIX-AUTHORITY-TRUST-BUNDLE" || this.#bundle.version !== 1 ||
          this.#bundle.authorityId !== this.#anchor.authorityId || this.#bundle.manifests.length === 0) {
        return { status: "invalid", reason: "Trust bundle schema, authority, or manifest chain is invalid." };
      }
      const manifestState = await this.#verifyManifestChain(nowMs);
      if (manifestState.status !== "authenticated") return manifestState;
      await this.#verifyStatusChain(manifestState.keyTimeline, nowMs);
      await this.#verifyContextChains(manifestState.keyTimeline, nowMs);

      const latest = this.#bundle.manifests[this.#bundle.manifests.length - 1]!;
      const latestPayload = latest.payload;
      const manifestAge = nowMs - Date.parse(latestPayload.issuedAt);
      if (Date.parse(latestPayload.validUntil) <= nowMs ||
          manifestAge > latestPayload.policy.manifestMaxAgeMs) {
        return { status: "stale", reason: "The latest authority manifest is expired or older than its signed freshness policy." };
      }
      if (nowMs < Date.parse(latestPayload.issuedAt) - latestPayload.policy.maxClockSkewMs) {
        return { status: "stale", reason: "The latest authority manifest is future-dated beyond the allowed clock skew." };
      }
      return Object.freeze({
        status: "authenticated",
        authorityId: latestPayload.authorityId,
        manifestRevision: latestPayload.revision,
        manifestDigest: manifestState.manifestDigest,
        activeSigner: manifestState.activeSigner,
        roster: latestPayload.roster,
        manifest: latestPayload,
      });
    } catch (error) {
      return Object.freeze({
        status: "invalid",
        reason: error instanceof Error ? error.message : "Authority trust validation failed.",
      });
    }
  }

  /** Resolve the historical authority identity pinned by one finalized ticket. */
  async resolveAuthority(authorityId: import("../identity/ids.js").AuthorityId, expected?: AuthorityTrustReference): Promise<AuthorityTrustResolution> {
    if (authorityId !== this.#anchor.authorityId) return { status: "invalid", reason: "Requested authority does not match the out-of-band trust anchor." };
    const verification = await this.verifyBundle();
    if (verification.status === "invalid") return { status: "invalid", reason: verification.reason };
    if (verification.status === "stale") return { status: "stale", reason: verification.reason };
    const manifest = expected ? this.#findManifestForRoster(expected.roster, expected.authorizedAt) : this.#bundle.manifests[this.#bundle.manifests.length - 1];
    if (!manifest) return { status: "missing", reason: "The ticket-pinned authority roster is not in the authenticated trust bundle." };
    const signerId = expected?.signerId ?? manifest.payload.signer.signerId;
    const rosterSigner = manifest.payload.roster.signers.find((entry) => entry.signerId === signerId);
    if (!rosterSigner || rosterSigner.role !== "authority") return { status: "invalid", reason: "The ticket authority signer is absent from the selected authenticated roster." };
    const authority = manifest.payload.authority;
    if (authority.authorityId !== authorityId || authority.keyId !== rosterSigner.keyId || authority.publicKeyFingerprint !== rosterSigner.publicKeyFingerprint ||
        (expected !== undefined && (authority.keyId !== expected.keyId || authority.publicKeyFingerprint !== expected.publicKeyFingerprint || rosterSigner.signerId !== expected.signerId))) {
      return { status: "invalid", reason: "The manifest authority identity does not match the ticket-pinned authority signer." };
    }
    return { status: "trusted", authority };
  }

  /** Resolve a signer only from the exact roster revision pinned by the ticket. */
  async resolveSigner(
    authorityId: import("../identity/ids.js").AuthorityId,
    signerId: import("../identity/ids.js").SignerId,
    expectedRoster?: TicketTrustReference,
    authorization?: SignerAuthorizationReference,
  ): Promise<SignerTrustResolution> {
    if (authorityId !== this.#anchor.authorityId) return { status: "invalid", reason: "Requested authority does not match the out-of-band trust anchor." };
    const verification = await this.verifyBundle();
    if (verification.status === "invalid") return { status: "invalid", reason: verification.reason };
    if (verification.status === "stale") return { status: "stale", reason: verification.reason };
    const manifest = expectedRoster ? this.#findManifestForRoster(expectedRoster, authorization?.authorizedAt) : this.#bundle.manifests[this.#bundle.manifests.length - 1];
    if (!manifest) return { status: "missing", reason: "The ticket-pinned authenticated signer roster is unavailable." };
    const signer = manifest.payload.roster.signers.find((entry) => entry.signerId === signerId);
    if (!signer) return { status: "missing", reason: "Signer is not enrolled in the ticket-pinned authority roster." };
    if (authorization?.role !== undefined && signer.role !== authorization.role) {
      return { status: "unauthorized", reason: "The roster signer role does not match the ticket proof role." };
    }
    if (signer.role === "issuer") {
      const issuerId = authorization?.principalId;
      const requiredScope = authorization?.requiredScope ?? TICKET_ISSUANCE_SCOPE;
      const authorizedAt = authorization?.authorizedAt;
      if (!issuerId || !authorizedAt) return { status: "unauthorized", reason: "Issuer signer resolution requires the issuer principal and signed issuance timestamp." };
      assertCanonicalUtcTimestamp(authorizedAt, "signerAuthorization.authorizedAt");
      const delegation = manifest.payload.issuerDelegations.find((entry) => entry.signerId === signerId && entry.issuerId === issuerId);
      if (!delegation || !delegation.scopes.includes(requiredScope) || Date.parse(authorizedAt) < Date.parse(delegation.notBefore) || Date.parse(authorizedAt) >= Date.parse(delegation.expiresAt)) {
        return { status: "unauthorized", reason: "No authority-signed issuer delegation grants this signer the required scope at ticket issuance time." };
      }
    } else if (authorization?.principalId !== undefined && signer.principalId !== authorization.principalId) {
      return { status: "unauthorized", reason: "The roster signer principal does not match the expected ticket principal." };
    }
    return { status: "trusted", signer };
  }

  #findManifestForRoster(expected: TicketTrustReference, authorizedAt?: string): SignedAuthorityManifest | undefined {
    const matches = this.#bundle.manifests.filter((entry) =>
      entry.payload.roster.version === expected.version &&
      entry.payload.roster.digest.equals(expected.digest) &&
      (authorizedAt === undefined ||
        (Date.parse(entry.payload.issuedAt) <= Date.parse(authorizedAt) &&
         Date.parse(authorizedAt) < Date.parse(entry.payload.validUntil))),
    );
    return matches[matches.length - 1];
  }
  /** Resolve the exact ticket-pinned signer roster only after full authority-chain authentication. */
  async resolveRoster(
    authorityId: import("../identity/ids.js").AuthorityId,
    expected: { readonly version: string; readonly digest: TicketDigest },
  ): Promise<AuthoritySignerRosterResolution> {
    if (authorityId !== this.#anchor.authorityId) return { status: "invalid", reason: "Requested authority does not match the provisioned trust anchor." };
    const verification = await this.verifyBundle();
    if (verification.status === "invalid") return { status: "invalid", reason: verification.reason };
    if (verification.status === "stale") return { status: "stale", reason: verification.reason };
    for (const manifest of this.#bundle.manifests) {
      const roster = manifest.payload.roster;
      if (roster.version === expected.version && roster.digest.equals(expected.digest)) {
        if (roster.expiresAt !== undefined && Date.parse(roster.expiresAt) <= this.#clock.now().getTime()) {
          return { status: "stale", reason: "The ticket-pinned signer roster is past its authenticated expiry." };
        }
        return { status: "authenticated", roster };
      }
    }
    return { status: "missing", reason: "The trust bundle does not contain the exact ticket-pinned roster revision and digest." };
  }

  /** Resolve a ticket's latest authenticated active/revoked status at the supplied UTC time. */
  async resolveStatus(
    authorityId: import("../identity/ids.js").AuthorityId,
    ticketId: import("../identity/ids.js").TicketId,
    now: string,
  ): Promise<TicketStatusResolution> {
    assertCanonicalUtcTimestamp(now, "status.now");
    if (authorityId !== this.#anchor.authorityId) return { status: "invalid", reason: "Ticket authority does not match the trust anchor." };
    const verification = await this.verifyBundle();
    if (verification.status === "invalid") return { status: "invalid", reason: verification.reason };
    if (verification.status === "stale") return { status: "stale", reason: verification.reason };
    const updates = this.#bundle.statusUpdates;
    if (updates.length === 0) return { status: "missing", reason: "No authenticated ticket-status snapshot is provisioned." };
    const latest = updates[updates.length - 1]!;
    const nowMs = Date.parse(now);
    if (Date.parse(latest.payload.validUntil) <= nowMs ||
        nowMs - Date.parse(latest.payload.issuedAt) > verification.manifest.policy.statusMaxAgeMs) {
      return { status: "stale", reason: "The latest authenticated status snapshot is expired or stale." };
    }
    const revoked = latest.payload.revokedTickets.find((entry) => entry.ticketId === ticketId);
    const base = {
      authorityId,
      ticketId,
      statusVersion: String(latest.payload.revision),
      checkedAt: latest.payload.issuedAt,
      validUntil: latest.payload.validUntil,
    };
    if (revoked) return {
      status: "revoked",
      ...base,
      revokedAt: revoked.revokedAt,
      ...(revoked.reason !== undefined ? { reason: revoked.reason } : {}),
    };
    return { status: "active", ...base };
  }

  /** Resolve the signed profile-context snapshot referenced by a ticket. */
  async resolve(reference: AuthorityContextReference): Promise<AuthorityContextResolution> {
    if (reference.authorityId !== this.#anchor.authorityId) return { status: "invalid", reason: "Context authority does not match the provisioned trust anchor." };
    const verification = await this.verifyBundle();
    if (verification.status === "invalid") return { status: "invalid", reason: verification.reason };
    if (verification.status === "stale") return { status: "stale", snapshot: this.#staleContextSnapshot(reference, verification.reason) };
    const updates = this.#bundle.contextUpdates.filter((entry) =>
      entry.payload.profile.id === reference.profile.id && entry.payload.profile.version === reference.profile.version,
    ).sort((left, right) => left.payload.revision - right.payload.revision);
    if (updates.length === 0) return { status: "missing", reason: "No authenticated authority-context snapshot is provisioned for this profile." };
    const pinned = updates.find((entry) => entry.payload.revision === reference.revision);
    if (!pinned) {
      return { status: "incomplete", reason: "The trust bundle does not contain the context revision referenced by this ticket.", missingRevisions: [reference.revision] };
    }
    if (reference.digest !== undefined && !digestSignedAuthorityContextUpdate(pinned).equals(reference.digest)) {
      return { status: "invalid", reason: "The resolved context digest does not match the ticket-pinned reference." };
    }
    const nowMs = this.#clock.now().getTime();
    if (Date.parse(pinned.payload.effectiveAt) > nowMs) return { status: "missing", reason: "The authority-context revision referenced by this ticket is not effective yet." };
    const effective = updates.filter((entry) => Date.parse(entry.payload.effectiveAt) <= nowMs);
    if (effective.length === 0) return { status: "missing", reason: "No authority-context revision is effective yet." };
    const latest = effective[effective.length - 1]!;
    const digest = digestSignedAuthorityContextUpdate(latest);
    const age = nowMs - Date.parse(latest.payload.issuedAt);
    const fresh = Date.parse(latest.payload.validUntil) > nowMs && age <= verification.manifest.policy.contextMaxAgeMs;
    const snapshot: AuthorityContextSnapshot = Object.freeze({
      reference: Object.freeze({
        authorityId: reference.authorityId,
        profile: Object.freeze({ ...reference.profile }),
        revision: latest.payload.revision,
        digest,
      }),
      freshness: fresh ? "current" : "stale",
      issuedAt: latest.payload.issuedAt,
      effectiveAt: latest.payload.effectiveAt,
      payload: Object.freeze({
        state: latest.payload.state,
        value: latest.payload.payload,
      }),
    });
    return fresh
      ? { status: "current", snapshot }
      : { status: "stale", snapshot };
  }

  /** Check whether an issuer is currently delegated for the requested action scope. */
  async authorizeIssuer(issuerId: string, scope: string, at = this.#clock.now().toISOString()): Promise<AuthorityIssuerAuthorization> {
    const parsedIssuer = parseIssuerId(issuerId);
    if (typeof scope !== "string" || scope.length === 0 || scope.length > 128) throw new TypeError("Issuer authorization scope must be a non-empty bounded string.");
    assertCanonicalUtcTimestamp(at, "issuerAuthorization.at");
    const verification = await this.verifyBundle();
    if (verification.status === "invalid") return { status: "unauthorized", issuerId: parsedIssuer, scopes: [], reason: verification.reason };
    if (verification.status === "stale") return { status: "stale", issuerId: parsedIssuer, scopes: [], reason: verification.reason };
    const delegation = verification.manifest.issuerDelegations.find((entry) => entry.issuerId === parsedIssuer);
    if (!delegation || Date.parse(at) < Date.parse(delegation.notBefore) ||
        Date.parse(at) >= Date.parse(delegation.expiresAt) || !delegation.scopes.includes(scope)) {
      return { status: "unauthorized", issuerId: parsedIssuer, scopes: [], reason: "No current authority-signed issuer delegation grants the requested scope." };
    }
    return { status: "authorized", issuerId: parsedIssuer, scopes: delegation.scopes };
  }

  /** Expose authenticated origins only after the bundle has passed chain validation. */
  async isMetadataOriginTrusted(input: string | URL): Promise<boolean> {
    const verification = await this.verifyBundle();
    if (verification.status !== "authenticated") return false;
    let url: URL;
    try { url = input instanceof URL ? input : new URL(input); } catch { return false; }
    if (url.protocol !== "https:" || url.username || url.password) return false;
    return verification.manifest.metadataOrigins.includes(url.origin);
  }

  /**
   * Check an origin only for the authority identity pinned by this service's
   * out-of-band trust anchor. A ticket from another authority cannot borrow
   * this bundle's metadata-origin allowlist.
   */
  async isMetadataOriginTrustedForAuthority(authorityId: string, input: string | URL): Promise<boolean> {
    if (authorityId !== this.#anchor.authorityId) return false;
    return this.isMetadataOriginTrusted(input);
  }

  /** Return the current authenticated manifest checkpoint for independent persistence. */
  async getCheckpoint(): Promise<AuthorityManifestCheckpoint> {
    const verification = await this.verifyBundle();
    if (verification.status !== "authenticated") throw new TicketTrustError(
      verification.reason,
      verification.status === "stale" ? MAJIK_TICKET_ERROR.TRUST_DATA_STALE : MAJIK_TICKET_ERROR.UNTRUSTED_AUTHORITY,
    );
    return Object.freeze({
      schema: "MJKTIX-AUTHORITY-CHECKPOINT",
      version: 1,
      authorityId: this.#anchor.authorityId,
      revision: verification.manifestRevision,
      digest: verification.manifestDigest,
    });
  }

  async #verifyManifestChain(nowMs: number): Promise<
    | { readonly status: "authenticated"; readonly activeSigner: TicketSignerIdentity; readonly manifestDigest: TicketDigest; readonly keyTimeline: readonly AuthorityKeyTimelineEntry[] }
    | { readonly status: "stale" | "invalid"; readonly reason: string }
  > {
    let previousDigest: TicketDigest | undefined;
    let previousIssuedAt = Number.NEGATIVE_INFINITY;
    let lastTransitionEffectiveAt = Number.NEGATIVE_INFINITY;
    const timeline: AuthorityKeyTimelineEntry[] = [
      { effectiveAt: Number.NEGATIVE_INFINITY, signer: this.#anchor.rootSigner, authority: this.#anchor.rootAuthority },
    ];
    let latestDigest: TicketDigest | undefined;
    for (let index = 0; index < this.#bundle.manifests.length; index += 1) {
      const entry = this.#bundle.manifests[index]!;
      const payload = entry.payload;
      validateAuthorityManifestPayload(payload);
      const expectedRevision = this.#anchor.minimumManifestRevision + index;
      if (payload.authorityId !== this.#anchor.authorityId || payload.revision !== expectedRevision) throw new Error("Authority manifest revisions must be contiguous and match the out-of-band anchor.");
      if (payload.revision === 1 && payload.previousDigest !== undefined) throw new Error("First authority manifest must not have a predecessor.");
      if (payload.revision > 1 && (!previousDigest || !payload.previousDigest?.equals(previousDigest))) throw new Error("Authority manifest predecessor digest does not match the previous signed manifest.");
      const issuedAt = Date.parse(payload.issuedAt);
      if (issuedAt < previousIssuedAt || issuedAt > nowMs + payload.policy.maxClockSkewMs) throw new Error("Manifest issue timestamps are not monotonic or are future-dated.");
      const activeAtIssue = timelineEntryAt(timeline, issuedAt);
      if (!sameSignerIdentity(payload.signer, activeAtIssue.signer)) throw new Error("Manifest was not signed by the authority key active at its signed issue time.");
      if (!sameAuthorityIdentity(payload.authority, activeAtIssue.authority)) throw new Error("Manifest authority identity does not match the independently anchored key-transition chain.");
      if (!await this.#signatureVerifier.verify({
        purpose: "authority-manifest-v1",
        payload: buildAuthorityManifestSigningBytes(payload),
        timestamp: payload.issuedAt,
        validUntil: payload.validUntil,
        signer: payload.signer,
        requiredAlgorithms: payload.signer.algorithmCapabilities,
      }, entry.signature)) throw new Error("Authority manifest signature failed verification.");
      if (index === 0 && this.#anchor.initialManifestDigest && !digestSignedAuthorityManifest(entry).equals(this.#anchor.initialManifestDigest)) throw new Error("First signed manifest does not match the independently pinned digest.");
      latestDigest = digestSignedAuthorityManifest(entry);
      previousDigest = latestDigest;
      previousIssuedAt = issuedAt;
      if (payload.keyTransition) {
        const transition = payload.keyTransition;
        const effectiveAt = Date.parse(transition.effectiveAt);
        if (effectiveAt < issuedAt || effectiveAt <= lastTransitionEffectiveAt) throw new Error("Authority key transitions must have strictly increasing effective times no earlier than their authorizing manifest.");
        const proof = await this.#signatureVerifier.verify({
          purpose: "authority-key-transition-v1",
          payload: buildAuthorityKeyTransitionSigningBytes({ authorityId: payload.authorityId, nextSigner: transition.nextSigner, nextAuthority: transition.nextAuthority, effectiveAt: transition.effectiveAt, previousManifestRevision: payload.revision }),
          timestamp: payload.issuedAt,
          signer: transition.nextSigner,
          requiredAlgorithms: transition.nextSigner.algorithmCapabilities,
        }, transition.proofOfPossession);
        if (!proof) throw new Error("New authority key proof-of-possession failed verification.");
        timeline.push({ effectiveAt, signer: transition.nextSigner, authority: transition.nextAuthority });
        lastTransitionEffectiveAt = effectiveAt;
      }
    }
    if (!latestDigest || !previousDigest) throw new Error("Authority manifest chain is empty.");
    if (this.#checkpoint) {
      validateAuthorityCheckpoint(this.#checkpoint);
      if (this.#checkpoint.authorityId !== this.#anchor.authorityId || this.#bundle.manifests.length < this.#checkpoint.revision || !digestAtRevision(this.#bundle.manifests, this.#checkpoint.revision)?.equals(this.#checkpoint.digest)) throw new Error("Authority trust bundle is behind or forks the independently retained checkpoint.");
    }
    const active = timelineEntryAt(timeline, nowMs);
    const latest = this.#bundle.manifests[this.#bundle.manifests.length - 1]!;
    if (!sameSignerIdentity(latest.payload.signer, active.signer)) return { status: "stale", reason: "An authority key transition has become effective; a manifest signed by the replacement key is required." };
    return { status: "authenticated", activeSigner: active.signer, manifestDigest: latestDigest, keyTimeline: Object.freeze(timeline.map((entry) => Object.freeze(entry))) };
  }
  async #verifyStatusChain(keyTimeline: readonly AuthorityKeyTimelineEntry[], nowMs: number): Promise<void> {
    let previousDigest: TicketDigest | undefined;
    let previousIssuedAt = -Infinity;
    let previousRevocations = new Map<TicketId, { readonly revokedAt: string; readonly reason?: string }>();
    for (let index = 0; index < this.#bundle.statusUpdates.length; index += 1) {
      const update = this.#bundle.statusUpdates[index]!;
      const payload = update.payload;
      validateTicketStatusUpdatePayload(payload);
      if (payload.authorityId !== this.#anchor.authorityId || payload.revision !== index + 1 ||
          (index === 0 ? payload.previousDigest !== undefined : !payload.previousDigest?.equals(previousDigest))) {
        throw new Error("Ticket status revisions are not a contiguous predecessor-linked chain.");
      }
      const issuedAt = Date.parse(payload.issuedAt);
      if (issuedAt < previousIssuedAt || issuedAt > nowMs + this.#bundle.manifests[this.#bundle.manifests.length - 1]!.payload.policy.maxClockSkewMs) throw new Error("Ticket status update timestamps are not monotonic or are future-dated.");
      const signer = signerAt(keyTimeline, issuedAt);
      if (!sameSignerIdentity(payload.signer, signer)) throw new Error("Ticket status update was not signed by the active authority key at issue time.");
      const valid = await this.#signatureVerifier.verify({
        purpose: "ticket-status-update-v1",
        payload: buildTicketStatusUpdateSigningBytes(payload),
        timestamp: payload.issuedAt,
        validUntil: payload.validUntil,
        signer: payload.signer,
        requiredAlgorithms: payload.signer.algorithmCapabilities,
      }, update.signature);
      if (!valid) throw new Error("Ticket status update signature failed verification.");
      const current = new Map<TicketId, { readonly revokedAt: string; readonly reason?: string }>(payload.revokedTickets.map((entry) => [entry.ticketId, { revokedAt: entry.revokedAt, ...(entry.reason !== undefined ? { reason: entry.reason } : {}) }] as const));
      for (const [priorId, priorValue] of previousRevocations) {
        const nextValue = current.get(priorId);
        if (!nextValue || nextValue.revokedAt !== priorValue.revokedAt || nextValue.reason !== priorValue.reason) {
          throw new Error("Ticket revocation entries are terminal and immutable; later status snapshots must retain each original entry exactly.");
        }
      }
      previousRevocations = current;
      previousDigest = digestSignedTicketStatusUpdate(update);
      previousIssuedAt = issuedAt;
    }
  }

  async #verifyContextChains(keyTimeline: readonly AuthorityKeyTimelineEntry[], nowMs: number): Promise<void> {
    const groups = new Map<string, SignedAuthorityContextUpdate[]>();
    for (const update of this.#bundle.contextUpdates) {
      const key = update.payload.profile.id + "@" + update.payload.profile.version;
      const entries = groups.get(key) ?? [];
      entries.push(update);
      groups.set(key, entries);
    }
    for (const [profileKey, entries] of groups) {
      entries.sort((a, b) => a.payload.revision - b.payload.revision);
      let previousDigest: TicketDigest | undefined;
      let previousIssuedAt = -Infinity;
      for (let index = 0; index < entries.length; index += 1) {
        const update = entries[index]!;
        const payload = update.payload;
        validateAuthorityContextUpdatePayload(payload);
        if (payload.authorityId !== this.#anchor.authorityId || payload.revision !== index + 1 ||
            (index === 0 ? payload.previousDigest !== undefined : !payload.previousDigest?.equals(previousDigest))) {
          throw new Error("Authority context revisions are not a contiguous predecessor-linked chain for " + profileKey + ".");
        }
        const issuedAt = Date.parse(payload.issuedAt);
        if (issuedAt < previousIssuedAt || issuedAt > nowMs + this.#bundle.manifests[this.#bundle.manifests.length - 1]!.payload.policy.maxClockSkewMs) throw new Error("Authority context update timestamps are not monotonic or are future-dated.");
        const signer = signerAt(keyTimeline, issuedAt);
        if (!sameSignerIdentity(payload.signer, signer)) throw new Error("Authority context update was not signed by the active authority key at issue time.");
        const valid = await this.#signatureVerifier.verify({
          purpose: "authority-context-update-v1",
          payload: buildAuthorityContextUpdateSigningBytes(payload),
          timestamp: payload.issuedAt,
          validUntil: payload.validUntil,
          signer: payload.signer,
          requiredAlgorithms: payload.signer.algorithmCapabilities,
        }, update.signature);
        if (!valid) throw new Error("Authority context update signature failed verification.");
        previousDigest = digestSignedAuthorityContextUpdate(update);
        previousIssuedAt = issuedAt;
      }
    }
  }

  #validateAnchor(): void {
    const anchor = this.#anchor;
    if (!anchor || anchor.schema !== "MJKTIX-AUTHORITY-TRUST-ANCHOR" || anchor.version !== 1) throw new Error("Authority trust anchor schema/version is invalid.");
    parseAuthorityId(anchor.authorityId);
    assertCanonicalUtcTimestamp(anchor.provisionedAt, "anchor.provisionedAt");
    assertPositiveInteger(anchor.minimumManifestRevision, "anchor.minimumManifestRevision");
    if (anchor.minimumManifestRevision !== 1) throw new Error("This trust-bundle version requires a complete manifest chain starting at revision 1.");
    if (anchor.rootSigner.role !== "authority" ||
        (anchor.rootSigner.principalId !== undefined && anchor.rootSigner.principalId !== anchor.authorityId)) {
      throw new Error("Out-of-band root signer must be an authority-role key for the pinned authority.");
    }
    if (anchor.rootAuthority.authorityId !== anchor.authorityId ||
        anchor.rootAuthority.keyId !== anchor.rootSigner.keyId ||
        anchor.rootAuthority.publicKeyFingerprint !== anchor.rootSigner.publicKeyFingerprint ||
        !(anchor.rootAuthority.publicKey instanceof Uint8Array) || anchor.rootAuthority.publicKey.byteLength !== 32 ||
        anchor.rootAuthority.algorithmCapabilities.length !== anchor.rootSigner.algorithmCapabilities.length ||
        !anchor.rootAuthority.algorithmCapabilities.every((algorithm) => anchor.rootSigner.algorithmCapabilities.includes(algorithm))) {
      throw new Error("Out-of-band root authority identity must exactly match the pinned root signer.");
    }
    if (anchor.initialManifestDigest) assertTicketDigest(anchor.initialManifestDigest, "anchor.initialManifestDigest");
    if (this.#bundle.authorityId !== anchor.authorityId) throw new Error("Trust bundle authority ID does not match its out-of-band anchor.");
  }

  #staleContextSnapshot(reference: AuthorityContextReference, reason: string): AuthorityContextSnapshot {
    return Object.freeze({
      reference,
      freshness: "stale" as AuthorityContextFreshness,
      issuedAt: this.#anchor.provisionedAt,
      effectiveAt: this.#anchor.provisionedAt,
      payload: Object.freeze({ unavailable: true, reason }),
    });
  }
}

type AuthorityKeyTimelineEntry = {
  readonly effectiveAt: number;
  readonly signer: TicketSignerIdentity;
  readonly authority: TicketAuthorityIdentity;
};

function timelineEntryAt(timeline: readonly AuthorityKeyTimelineEntry[], timestamp: number): AuthorityKeyTimelineEntry {
  let selected = timeline[0]!;
  for (const entry of timeline) {
    if (entry.effectiveAt <= timestamp) selected = entry;
    else break;
  }
  return selected;
}

function signerAt(timeline: readonly AuthorityKeyTimelineEntry[], timestamp: number): TicketSignerIdentity {
  return timelineEntryAt(timeline, timestamp).signer;
}

function sameAuthorityIdentity(left: TicketAuthorityIdentity, right: TicketAuthorityIdentity): boolean {
  return left.authorityId === right.authorityId &&
    left.keyId === right.keyId &&
    left.publicKeyFingerprint === right.publicKeyFingerprint &&
    left.algorithmCapabilities.length === right.algorithmCapabilities.length &&
    left.algorithmCapabilities.every((algorithm) => right.algorithmCapabilities.includes(algorithm)) &&
    left.publicKey.byteLength === right.publicKey.byteLength &&
    left.publicKey.every((byte, index) => byte === right.publicKey[index]);
}

function digestAtRevision(manifests: readonly SignedAuthorityManifest[], revision: number): TicketDigest | undefined {
  return manifests[revision - 1] ? digestSignedAuthorityManifest(manifests[revision - 1]!) : undefined;
}

function validateAuthorityCheckpoint(checkpoint: AuthorityManifestCheckpoint): void {
  if (!checkpoint || checkpoint.schema !== "MJKTIX-AUTHORITY-CHECKPOINT" || checkpoint.version !== 1) throw new Error("Authority checkpoint schema/version is invalid.");
  parseAuthorityId(checkpoint.authorityId);
  assertPositiveInteger(checkpoint.revision, "checkpoint.revision");
  assertTicketDigest(checkpoint.digest, "checkpoint.digest");
}

function sameSignerIdentity(left: TicketSignerIdentity, right: TicketSignerIdentity): boolean {
  const sorted = (values: readonly string[]) => [...values].sort();
  const leftKeys = [...left.verificationKeys].sort((a, b) => a.id.localeCompare(b.id));
  const rightKeys = [...right.verificationKeys].sort((a, b) => a.id.localeCompare(b.id));
  return left.signerId === right.signerId &&
    left.role === right.role &&
    left.keyId === right.keyId &&
    left.publicKeyFingerprint === right.publicKeyFingerprint &&
    left.principalId === right.principalId &&
    left.notBefore === right.notBefore &&
    left.expiresAt === right.expiresAt &&
    sorted(left.algorithmCapabilities).join("\0") === sorted(right.algorithmCapabilities).join("\0") &&
    leftKeys.length === rightKeys.length &&
    leftKeys.every((entry, index) => entry.id === rightKeys[index]?.id && entry.publicKey === rightKeys[index]?.publicKey) &&
    sorted(left.scopes ?? []).join("\0") === sorted(right.scopes ?? []).join("\0");
}
