import type { TicketId } from "../identity/ids.js";
import { deepFreeze } from "../validation/common.js";
import { validateTicketDocumentData } from "../validation/ticket.js";
import { cloneTicketMetadata } from "../validation/metadata.js";
import type {
  FinalizedTicketData,
  TicketDocumentData,
  TicketMetadata,
} from "./types.js";
import type { TicketProfileDataFor, TicketProfileId } from "./profiles.js";
import { TICKET_PROFILE_IDS } from "./profiles.js";
import { createDefaultTicketProfileRegistry, type TicketProfileRegistry } from "../profiles/registry.js";

/**
 * Immutable parsed ticket document. Parsing does not establish authenticity:
 * every instance starts unverified and requires an independent verifier.
 */
export class MajikTicketDocument<
  P extends TicketProfileId = TicketProfileId,
  TMetadata extends TicketMetadata = TicketMetadata,
  V extends number = number,
> {
  readonly #data: TicketDocumentData<P, TMetadata, V>;
  readonly #profiles: TicketProfileRegistry;
  readonly #requireProofs: boolean;

  constructor(
    data: TicketDocumentData<P, TMetadata, V>,
    expectedProfileId?: P,
    profiles: TicketProfileRegistry = createDefaultTicketProfileRegistry(),
    requireProofs = false,
  ) {
    validateTicketDocumentData(data, profiles, requireProofs);
    if (expectedProfileId !== undefined && data.profile.id !== expectedProfileId) {
      throw new TypeError(
        `Expected profile ${expectedProfileId}, received ${data.profile.id}.`,
      );
    }
    const snapshot = data.metadata === undefined
      ? data
      : { ...data, metadata: cloneTicketMetadata(data.metadata) };
    this.#data = deepFreeze(snapshot) as TicketDocumentData<P, TMetadata, V>;
    this.#profiles = profiles;
    this.#requireProofs = requireProofs;
    Object.freeze(this);
  }

  get format() { return this.#data.format; }
  get protocolVersion() { return this.#data.protocolVersion; }
  get ticketId(): TicketId { return this.#data.ticketId; }
  get authorityId() { return this.#data.authorityId; }
  get issuerId() { return this.#data.issuerId; }
  get profile() { return this.#data.profile; }
  get profileData(): Readonly<TicketProfileDataFor<P, V>> { return this.#data.profileData; }
  get validity() { return this.#data.validity; }
  get usage() { return this.#data.usage; }
  get signingPolicy() { return this.#data.signingPolicy; }
  get holderPolicy() { return this.#data.holderPolicy; }
  get extensions() { return this.#data.extensions; }
  /**
   * Return a detached metadata snapshot. Embedded Uint8Array values are copied
   * because JavaScript cannot freeze typed-array elements.
   */
  get metadata(): TMetadata | undefined {
    return cloneTicketMetadata(this.#data.metadata);
  }
  get proofs() { return this.#data.proofs; }
  get transferPolicy() { return this.#data.transferPolicy; }
  get authorityContext() { return this.#data.authorityContext; }
  get supersedes() { return this.#data.supersedes; }
  /** Always unverified at the document-model layer. */
  get trustState(): "unverified" { return "unverified"; }

  /**
   * Return a read-only logical view. Metadata byte arrays are detached from the
   * private document snapshot; this is not a canonical wire serialization.
   */
  toData(): TicketDocumentData<P, TMetadata, V> {
    if (this.#data.metadata === undefined) return this.#data;
    return Object.freeze({
      ...this.#data,
      metadata: cloneTicketMetadata(this.#data.metadata),
    }) as TicketDocumentData<P, TMetadata, V>;
  }

  /**
   * Create a new immutable document snapshot with replacement display metadata.
   *
   * The existing document is not modified. All signed ticket data and the
   * complete proof bundle are retained unchanged; metadata remains unsigned
   * and outside both V1 digest scopes. Pass undefined to remove metadata.
   */
  withMetadata(metadata: TMetadata | undefined): MajikTicketDocument<P, TMetadata, V> {
    const { metadata: _previousMetadata, ...dataWithoutMetadata } = this.#data;
    const nextData = metadata === undefined
      ? dataWithoutMetadata
      : { ...dataWithoutMetadata, metadata };
    const replacement = new MajikTicketDocument<P, TMetadata, V>(
      nextData as TicketDocumentData<P, TMetadata, V>,
      this.#data.profile.id as P,
      this.#profiles,
      this.#requireProofs || this.#data.proofs !== undefined,
    );
    return projectTicketProfile(replacement, this.#profiles);
  }
}

/**
 * Structurally finalized document. Its cryptographic authenticity and current
 * eligibility still have to be established by MajikTicketVerifier.
 */
export class FinalizedTicket<
  P extends TicketProfileId = TicketProfileId,
  TMetadata extends TicketMetadata = TicketMetadata,
  V extends number = number,
> extends MajikTicketDocument<P, TMetadata, V> {
  constructor(
    data: FinalizedTicketData<P, TMetadata, V>,
    profiles: TicketProfileRegistry = createDefaultTicketProfileRegistry(),
  ) {
    super(data, undefined, profiles, true);
  }

  override get proofs() {
    return super.proofs!;
  }
}

/** Event-specific typed view over the common ticket document. */
export class EventTicket<
  TMetadata extends TicketMetadata = TicketMetadata,
  V extends number = number,
> extends MajikTicketDocument<"event-entry", TMetadata, V> {
  constructor(data: TicketDocumentData<"event-entry", TMetadata, V>, profiles?: TicketProfileRegistry) {
    super(data, TICKET_PROFILE_IDS.EVENT_ENTRY, profiles);
  }
  get eventId() { return this.profileData.eventId; }
  get scheduleRevisionAtIssue() { return this.profileData.scheduleRevisionAtIssue; }
}

/** Queue-specific typed view over the common ticket document. */
export class QueueTicket<TMetadata extends TicketMetadata = TicketMetadata> extends MajikTicketDocument<"queue", TMetadata> {
  constructor(data: TicketDocumentData<"queue", TMetadata>, profiles?: TicketProfileRegistry) {
    super(data, TICKET_PROFILE_IDS.QUEUE, profiles);
  }
}

/** Boarding-specific typed view over the common ticket document. */
export class BoardingPass<TMetadata extends TicketMetadata = TicketMetadata> extends MajikTicketDocument<"boarding", TMetadata> {
  constructor(data: TicketDocumentData<"boarding", TMetadata>, profiles?: TicketProfileRegistry) {
    super(data, TICKET_PROFILE_IDS.BOARDING, profiles);
  }
}

/** Reservation-specific typed view over the common ticket document. */
export class ReservationTicket<TMetadata extends TicketMetadata = TicketMetadata> extends MajikTicketDocument<"reservation", TMetadata> {
  constructor(data: TicketDocumentData<"reservation", TMetadata>, profiles?: TicketProfileRegistry) {
    super(data, TICKET_PROFILE_IDS.RESERVATION, profiles);
  }
}

/** Claim-stub typed view over the common ticket document. */
export class ClaimTicket<TMetadata extends TicketMetadata = TicketMetadata> extends MajikTicketDocument<"claim", TMetadata> {
  constructor(data: TicketDocumentData<"claim", TMetadata>, profiles?: TicketProfileRegistry) {
    super(data, TICKET_PROFILE_IDS.CLAIM, profiles);
  }
}

/** Facility access typed view over the common ticket document. */
export class AccessPass<TMetadata extends TicketMetadata = TicketMetadata> extends MajikTicketDocument<"access-pass", TMetadata> {
  constructor(data: TicketDocumentData<"access-pass", TMetadata>, profiles?: TicketProfileRegistry) {
    super(data, TICKET_PROFILE_IDS.ACCESS_PASS, profiles);
  }
}

/** Project a common parsed document into its built-in profile subclass. */
export function projectTicketProfile<
  P extends TicketProfileId = TicketProfileId,
  TMetadata extends TicketMetadata = TicketMetadata,
  V extends number = number,
>(
  document: MajikTicketDocument<P, TMetadata, V>,
  profiles: TicketProfileRegistry = createDefaultTicketProfileRegistry(),
): MajikTicketDocument<P, TMetadata, V> {
  const data = document.toData();
  switch (data.profile.id) {
    case TICKET_PROFILE_IDS.EVENT_ENTRY:
      return new EventTicket<TMetadata, V>(
        data as unknown as TicketDocumentData<"event-entry", TMetadata, V>,
        profiles,
      ) as unknown as MajikTicketDocument<P, TMetadata, V>;
    case TICKET_PROFILE_IDS.QUEUE:
      return new QueueTicket<TMetadata>(data as unknown as TicketDocumentData<"queue", TMetadata>, profiles) as unknown as MajikTicketDocument<P, TMetadata, V>;
    case TICKET_PROFILE_IDS.BOARDING:
      return new BoardingPass<TMetadata>(data as unknown as TicketDocumentData<"boarding", TMetadata>, profiles) as unknown as MajikTicketDocument<P, TMetadata, V>;
    case TICKET_PROFILE_IDS.RESERVATION:
      return new ReservationTicket<TMetadata>(data as unknown as TicketDocumentData<"reservation", TMetadata>, profiles) as unknown as MajikTicketDocument<P, TMetadata, V>;
    case TICKET_PROFILE_IDS.CLAIM:
      return new ClaimTicket<TMetadata>(data as unknown as TicketDocumentData<"claim", TMetadata>, profiles) as unknown as MajikTicketDocument<P, TMetadata, V>;
    case TICKET_PROFILE_IDS.ACCESS_PASS:
      return new AccessPass<TMetadata>(data as unknown as TicketDocumentData<"access-pass", TMetadata>, profiles) as unknown as MajikTicketDocument<P, TMetadata, V>;
    default:
      return document;
  }
}
