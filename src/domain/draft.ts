import type { TicketDraftSnapshot, TicketProfileId } from "./types.js";
import { deepFreeze } from "../validation/common.js";
import { validateTicketDraftSnapshot } from "../validation/ticket.js";

/**
 * Validated unsigned issuance request. It has no proof bundle and cannot be
 * treated as a parsed, verified, finalized, or redeemable ticket document.
 */
export class MajikTicketDraft<P extends TicketProfileId = TicketProfileId> {
  readonly #snapshot: TicketDraftSnapshot<P>;

  private constructor(snapshot: TicketDraftSnapshot<P>) {
    validateTicketDraftSnapshot(snapshot);
    this.#snapshot = deepFreeze(snapshot) as TicketDraftSnapshot<P>;
    Object.freeze(this);
  }

  /** Create a validated draft snapshot. Prefer MajikTicketFactory.createDraft(). */
  static create<P extends TicketProfileId>(
    snapshot: TicketDraftSnapshot<P>,
  ): MajikTicketDraft<P> {
    return new MajikTicketDraft(snapshot);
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
  get metadata() { return this.#snapshot.metadata; }

  /** Return the immutable normalized snapshot used by issuance services. */
  toSnapshot(): TicketDraftSnapshot<P> {
    return this.#snapshot;
  }
}
