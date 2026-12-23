import type { TicketDraftSnapshot, TicketMetadata } from "./types.js";
import { deepFreeze } from "../validation/common.js";
import { validateTicketDraftSnapshot } from "../validation/ticket.js";
import { createDefaultTicketProfileRegistry, type TicketProfileRegistry } from "../profiles/registry.js";
import { TicketProfileId } from "./profiles.js";

/**
 * Validated unsigned issuance request. It has no proof bundle and cannot be
 * treated as a parsed, verified, finalized, or redeemable ticket document.
 */
export class MajikTicketDraft<
  P extends TicketProfileId = TicketProfileId,
  TMetadata extends TicketMetadata = TicketMetadata,
> {
  readonly #snapshot: TicketDraftSnapshot<P, TMetadata>;

  private constructor(snapshot: TicketDraftSnapshot<P, TMetadata>, profiles: TicketProfileRegistry) {
    validateTicketDraftSnapshot(snapshot, profiles);
    this.#snapshot = deepFreeze(snapshot) as TicketDraftSnapshot<P, TMetadata>;
    Object.freeze(this);
  }

  /** Create a validated draft snapshot. Prefer MajikTicketFactory.createDraft(). */
  static create<
    P extends TicketProfileId,
    TMetadata extends TicketMetadata = TicketMetadata,
  >(
    snapshot: TicketDraftSnapshot<P, TMetadata>,
    profiles: TicketProfileRegistry = createDefaultTicketProfileRegistry(),
  ): MajikTicketDraft<P, TMetadata> {
    return new MajikTicketDraft(snapshot, profiles);
  }

  /** UUIDv4 assigned to this draft before any signatures are collected. */
  get ticketId() { return this.#snapshot.ticketId; }
  /** Canonical UTC timestamp at which the draft snapshot was created. */
  get createdAt() { return this.#snapshot.createdAt; }
  /** Authority responsible for the ticket and its signed control records. */
  get authorityId() { return this.#snapshot.authorityId; }
  /** Issuer principal delegated by the authority to issue this ticket. */
  get issuerId() { return this.#snapshot.issuerId; }
  /** Versioned profile identifier describing the ticket's purpose. */
  get profile() { return this.#snapshot.profile; }
  /** Profile-specific claims that define the ticket's entitlement. */
  get profileData() { return this.#snapshot.profileData; }
  /** Requested absolute validity window for the ticket. */
  get validity() { return this.#snapshot.validity; }
  /** Signed single-use, limited-use, or unlimited-use policy. */
  get usage() { return this.#snapshot.usage; }
  /** Required signer identities, algorithms, roster revision, and staff policy. */
  get signingPolicy() { return this.#snapshot.signingPolicy; }
  /** Bearer or public-key-bound holder policy, including acceptance requirements. */
  get holderPolicy() { return this.#snapshot.holderPolicy; }
  /** Namespaced application extensions included in the signed ticket claims. */
  get extensions() { return this.#snapshot.extensions; }
  /** Optional display metadata; metadata is not part of the signed payload. */
  get metadata(): TMetadata | undefined { return this.#snapshot.metadata; }
  /** Signed policy describing whether and how the ticket may be transferred. */
  get transferPolicy() { return this.#snapshot.transferPolicy; }
  /** Optional reference to a separately authenticated authority-context revision. */
  get authorityContext() { return this.#snapshot.authorityContext; }
  /** Optional signed link to the exact ticket document replaced by this ticket. */
  get supersedes() { return this.#snapshot.supersedes; }

  /** Return the immutable normalized snapshot used by issuance services. */
  toSnapshot(): TicketDraftSnapshot<P, TMetadata> {
    return this.#snapshot;
  }
}
