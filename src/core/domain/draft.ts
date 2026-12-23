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
  V extends number = number,
> {
  readonly #snapshot: TicketDraftSnapshot<P, TMetadata, V>;

  private constructor(snapshot: TicketDraftSnapshot<P, TMetadata, V>, profiles: TicketProfileRegistry) {
    validateTicketDraftSnapshot(snapshot, profiles);
    this.#snapshot = deepFreeze(snapshot) as TicketDraftSnapshot<P, TMetadata, V>;
    Object.freeze(this);
  }

  /** Create a validated draft snapshot. Prefer MajikTicketFactory.createDraft(). */
  static create<
    P extends TicketProfileId,
    TMetadata extends TicketMetadata = TicketMetadata,
    V extends number = number,
  >(
    snapshot: TicketDraftSnapshot<P, TMetadata, V>,
    profiles: TicketProfileRegistry = createDefaultTicketProfileRegistry(),
  ): MajikTicketDraft<P, TMetadata, V> {
    return new MajikTicketDraft(snapshot, profiles);
  }

  get ticketId() { return this.#snapshot.ticketId; }
  get createdAt() { return this.#snapshot.createdAt; }
  get authorityId() { return this.#snapshot.authorityId; }
  get issuerId() { return this.#snapshot.issuerId; }
  get profile() { return this.#snapshot.profile; }
  get profileData() { return this.#snapshot.profileData; }
  get validity() { return this.#snapshot.validity; }
  get usage() { return this.#snapshot.usage; }
  get signingPolicy() { return this.#snapshot.signingPolicy; }
  get holderPolicy() { return this.#snapshot.holderPolicy; }
  get extensions() { return this.#snapshot.extensions; }
  get metadata(): TMetadata | undefined { return this.#snapshot.metadata; }
  get transferPolicy() { return this.#snapshot.transferPolicy; }
  get authorityContext() { return this.#snapshot.authorityContext; }
  get supersedes() { return this.#snapshot.supersedes; }

  /** Return the immutable normalized snapshot used by issuance services. */
  toSnapshot(): TicketDraftSnapshot<P, TMetadata, V> {
    return this.#snapshot;
  }
}
