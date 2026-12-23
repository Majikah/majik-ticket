import { CryptoIdentifierProvider, type IdentifierProvider } from "../identity/ids.js";
import type { TicketDraftInput, TicketDraftSnapshot, TicketMetadata } from "../domain/types.js";
import { MajikTicketDraft } from "../domain/draft.js";
import { createDefaultTicketProfileRegistry, type TicketProfileRegistry } from "../profiles/registry.js";
import { SystemClockProvider, type ClockProvider } from "../ports/clock.js";

/** Dependencies for validated ticket-draft creation. */
export interface MajikTicketFactoryOptions {
  readonly identifiers?: IdentifierProvider;
  readonly clock?: ClockProvider;
  readonly profiles?: TicketProfileRegistry;
}

/** Creates immutable draft snapshots and assigns TicketId before signing begins. */
export class MajikTicketFactory {
  readonly #identifiers: IdentifierProvider;
  readonly #clock: ClockProvider;
  readonly #profiles: TicketProfileRegistry;

  /** Create a factory with optional ID, clock, and profile-registry providers. */
  constructor(options: MajikTicketFactoryOptions = {}) {
    this.#identifiers = options.identifiers ?? new CryptoIdentifierProvider();
    this.#clock = options.clock ?? new SystemClockProvider();
    this.#profiles = options.profiles ?? createDefaultTicketProfileRegistry();
  }

  /** Validate profile claims and create a draft with a CSPRNG-backed UUIDv4. */
  createDraft<
    P extends TicketDraftInput["profile"]["id"],
    TMetadata extends TicketMetadata = TicketMetadata,
  >(
    input: TicketDraftInput<P, TMetadata>,
  ): MajikTicketDraft<P, TMetadata> {
    this.#profiles.validate(input.profile, input.profileData);
    const now = this.#clock.now();
    if (!(now instanceof Date) || !Number.isFinite(now.getTime())) {
      throw new TypeError("ClockProvider.now() must return a valid Date.");
    }
    const snapshot: TicketDraftSnapshot<P, TMetadata> = {
      ...input,
      ticketId: this.#identifiers.createTicketId(),
      createdAt: now.toISOString(),
      holderPolicy: input.holderPolicy ?? { mode: "bearer", acceptance: "none" },
      extensions: input.extensions ?? [],
      transferPolicy: input.transferPolicy ?? { mode: "non-transferable" },
    };
    return MajikTicketDraft.create(snapshot, this.#profiles);
  }
}
