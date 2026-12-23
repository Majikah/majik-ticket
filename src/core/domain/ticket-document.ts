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
> {
  readonly #data: TicketDocumentData<P, TMetadata>;
  readonly #profiles: TicketProfileRegistry;
  readonly #requireProofs: boolean;

  /**
   * Validate and freeze a parsed document snapshot.
   *
   * This constructor checks structure and profile claims only; it does not
   * authenticate signatures, authority trust, current status, or eligibility.
   */
  constructor(
    data: TicketDocumentData<P, TMetadata>,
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
    this.#data = deepFreeze(snapshot) as TicketDocumentData<P, TMetadata>;
    this.#profiles = profiles;
    this.#requireProofs = requireProofs;
    Object.freeze(this);
  }

  /** Protocol format marker (`MJKTIX`). */
  get format() { return this.#data.format; }
  /** Protocol version declared by the document. */
  get protocolVersion() { return this.#data.protocolVersion; }
  /** Stable UUIDv4 identifying this ticket. */
  get ticketId(): TicketId { return this.#data.ticketId; }
  /** Authority principal that issued and controls this ticket. */
  get authorityId() { return this.#data.authorityId; }
  /** Issuer principal recorded in the signed ticket claims. */
  get issuerId() { return this.#data.issuerId; }
  /** Versioned ticket profile descriptor. */
  get profile() { return this.#data.profile; }
  /** Typed, profile-specific entitlement claims. */
  get profileData(): Readonly<TicketProfileDataFor<P>> { return this.#data.profileData; }
  /** Signed issue, not-before, and expiry timestamps. */
  get validity() { return this.#data.validity; }
  /** Signed use allowance; live redemption counts are stored separately. */
  get usage() { return this.#data.usage; }
  /** Signer, algorithm, roster, and staff requirements committed by the issuer. */
  get signingPolicy() { return this.#data.signingPolicy; }
  /** Bearer or bound-holder policy recorded in the signed claims. */
  get holderPolicy() { return this.#data.holderPolicy; }
  /** Signed namespaced application extensions. */
  get extensions() { return this.#data.extensions; }
  /**
   * Return a detached metadata snapshot. Embedded Uint8Array values are copied
   * because JavaScript cannot freeze typed-array elements.
   */
  get metadata(): TMetadata | undefined {
    return cloneTicketMetadata(this.#data.metadata);
  }
  /** Cryptographic proof bundle, when the document has been finalized. */
  get proofs() { return this.#data.proofs; }
  /** Signed transfer restrictions. */
  get transferPolicy() { return this.#data.transferPolicy; }
  /** Reference to separately signed authority context, when present. */
  get authorityContext() { return this.#data.authorityContext; }
  /** Reference to the previous ticket document replaced by this one, when present. */
  get supersedes() { return this.#data.supersedes; }
  /** Always unverified at the document-model layer. */
  get trustState(): "unverified" { return "unverified"; }

  /**
   * Return a read-only logical view. Metadata byte arrays are detached from the
   * private document snapshot; this is not a canonical wire serialization.
   */
  toData(): TicketDocumentData<P, TMetadata> {
    if (this.#data.metadata === undefined) return this.#data;
    return Object.freeze({
      ...this.#data,
      metadata: cloneTicketMetadata(this.#data.metadata),
    }) as TicketDocumentData<P, TMetadata>;
  }

  /**
   * Create a new immutable document snapshot with replacement display metadata.
   *
   * The existing document is not modified. All signed ticket data and the
   * complete proof bundle are retained unchanged; metadata remains unsigned
   * and outside both V1 digest scopes. Pass undefined to remove metadata.
   */
  withMetadata(metadata: TMetadata | undefined): MajikTicketDocument<P, TMetadata> {
    const { metadata: _previousMetadata, ...dataWithoutMetadata } = this.#data;
    const nextData = metadata === undefined
      ? dataWithoutMetadata
      : { ...dataWithoutMetadata, metadata };
    const replacement = new MajikTicketDocument<P, TMetadata>(
      nextData as TicketDocumentData<P, TMetadata>,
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
> extends MajikTicketDocument<P, TMetadata> {
  /** Create a document whose data contains the complete finalized proof bundle. */
  constructor(
    data: FinalizedTicketData<P, TMetadata>,
    profiles: TicketProfileRegistry = createDefaultTicketProfileRegistry(),
  ) {
    super(data, undefined, profiles, true);
  }

  /** Return the required proof bundle guaranteed by this finalized document. */
  override get proofs() {
    return super.proofs!;
  }
}

/** Event-specific typed view over the common ticket document. */
export class EventTicket<
  TMetadata extends TicketMetadata = TicketMetadata,
> extends MajikTicketDocument<"event-entry", TMetadata> {
  /** Create an event-entry document after validating the event profile claims. */
  constructor(data: TicketDocumentData<"event-entry", TMetadata>, profiles?: TicketProfileRegistry) {
    super(data, TICKET_PROFILE_IDS.EVENT_ENTRY, profiles);
  }
  /** Stable event occurrence this ticket grants access to. */
  get eventId() { return this.profileData.eventId; }
  /** Event schedule revision used when the ticket entitlement was issued. */
  get scheduleRevisionAtIssue() { return this.profileData.scheduleRevisionAtIssue; }
}

/** Queue-specific typed view over the common ticket document. */
export class QueueTicket<TMetadata extends TicketMetadata = TicketMetadata> extends MajikTicketDocument<"queue", TMetadata> {
  /** Create a queue document after validating its queue profile claims. */
  constructor(data: TicketDocumentData<"queue", TMetadata>, profiles?: TicketProfileRegistry) {
    super(data, TICKET_PROFILE_IDS.QUEUE, profiles);
  }
}

/** Boarding-specific typed view over the common ticket document. */
export class BoardingPass<TMetadata extends TicketMetadata = TicketMetadata> extends MajikTicketDocument<"boarding", TMetadata> {
  /** Create a boarding-pass document after validating its travel claims. */
  constructor(data: TicketDocumentData<"boarding", TMetadata>, profiles?: TicketProfileRegistry) {
    super(data, TICKET_PROFILE_IDS.BOARDING, profiles);
  }
}

/** Reservation-specific typed view over the common ticket document. */
export class ReservationTicket<TMetadata extends TicketMetadata = TicketMetadata> extends MajikTicketDocument<"reservation", TMetadata> {
  /** Create a reservation document after validating its resource and time claims. */
  constructor(data: TicketDocumentData<"reservation", TMetadata>, profiles?: TicketProfileRegistry) {
    super(data, TICKET_PROFILE_IDS.RESERVATION, profiles);
  }
}

/** Claim-stub typed view over the common ticket document. */
export class ClaimTicket<TMetadata extends TicketMetadata = TicketMetadata> extends MajikTicketDocument<"claim", TMetadata> {
  /** Create a claim document after validating its collection entitlement. */
  constructor(data: TicketDocumentData<"claim", TMetadata>, profiles?: TicketProfileRegistry) {
    super(data, TICKET_PROFILE_IDS.CLAIM, profiles);
  }
}

/** Facility access typed view over the common ticket document. */
export class AccessPass<TMetadata extends TicketMetadata = TicketMetadata> extends MajikTicketDocument<"access-pass", TMetadata> {
  /** Create a facility access document after validating its zone and time claims. */
  constructor(data: TicketDocumentData<"access-pass", TMetadata>, profiles?: TicketProfileRegistry) {
    super(data, TICKET_PROFILE_IDS.ACCESS_PASS, profiles);
  }
}

/** Project a common parsed document into its built-in profile subclass. */
export function projectTicketProfile<
  P extends TicketProfileId = TicketProfileId,
  TMetadata extends TicketMetadata = TicketMetadata,
>(
  document: MajikTicketDocument<P, TMetadata>,
  profiles: TicketProfileRegistry = createDefaultTicketProfileRegistry(),
): MajikTicketDocument<P, TMetadata> {
  const data = document.toData();
  switch (data.profile.id) {
    case TICKET_PROFILE_IDS.EVENT_ENTRY:
      return new EventTicket<TMetadata>(
        data as unknown as TicketDocumentData<"event-entry", TMetadata>,
        profiles,
      ) as unknown as MajikTicketDocument<P, TMetadata>;
    case TICKET_PROFILE_IDS.QUEUE:
      return new QueueTicket<TMetadata>(data as unknown as TicketDocumentData<"queue", TMetadata>, profiles) as unknown as MajikTicketDocument<P, TMetadata>;
    case TICKET_PROFILE_IDS.BOARDING:
      return new BoardingPass<TMetadata>(data as unknown as TicketDocumentData<"boarding", TMetadata>, profiles) as unknown as MajikTicketDocument<P, TMetadata>;
    case TICKET_PROFILE_IDS.RESERVATION:
      return new ReservationTicket<TMetadata>(data as unknown as TicketDocumentData<"reservation", TMetadata>, profiles) as unknown as MajikTicketDocument<P, TMetadata>;
    case TICKET_PROFILE_IDS.CLAIM:
      return new ClaimTicket<TMetadata>(data as unknown as TicketDocumentData<"claim", TMetadata>, profiles) as unknown as MajikTicketDocument<P, TMetadata>;
    case TICKET_PROFILE_IDS.ACCESS_PASS:
      return new AccessPass<TMetadata>(data as unknown as TicketDocumentData<"access-pass", TMetadata>, profiles) as unknown as MajikTicketDocument<P, TMetadata>;
    default:
      return document;
  }
}
