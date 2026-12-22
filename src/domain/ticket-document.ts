import type { TicketId } from "../identity/ids.js";
import { deepFreeze } from "../validation/common.js";
import { validateTicketDocumentData } from "../validation/ticket.js";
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
    this.#data = deepFreeze(data) as TicketDocumentData<P, TMetadata>;
    Object.freeze(this);
  }

  get format() { return this.#data.format; }
  get protocolVersion() { return this.#data.protocolVersion; }
  get ticketId(): TicketId { return this.#data.ticketId; }
  get authorityId() { return this.#data.authorityId; }
  get issuerId() { return this.#data.issuerId; }
  get profile() { return this.#data.profile; }
  get profileData(): Readonly<TicketProfileDataFor<P>> { return this.#data.profileData; }
  get validity() { return this.#data.validity; }
  get usage() { return this.#data.usage; }
  get signingPolicy() { return this.#data.signingPolicy; }
  get holderPolicy() { return this.#data.holderPolicy; }
  get extensions() { return this.#data.extensions; }
  get metadata(): TMetadata | undefined { return this.#data.metadata; }
  get proofs() { return this.#data.proofs; }
  get transferPolicy() { return this.#data.transferPolicy; }
  get authorityContext() { return this.#data.authorityContext; }
  get supersedes() { return this.#data.supersedes; }
  /** Always unverified at the document-model layer. */
  get trustState(): "unverified" { return "unverified"; }

  /** Read-only logical view. This is not a canonical wire serialization. */
  toData(): TicketDocumentData<P, TMetadata> {
    return this.#data;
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
  constructor(
    data: FinalizedTicketData<P, TMetadata>,
    profiles: TicketProfileRegistry = createDefaultTicketProfileRegistry(),
  ) {
    super(data, undefined, profiles, true);
  }

  override get proofs() {
    return super.proofs!;
  }
}

/** Event-specific typed view over the common ticket document. */
export class EventTicket<TMetadata extends TicketMetadata = TicketMetadata> extends MajikTicketDocument<"event-entry", TMetadata> {
  constructor(data: TicketDocumentData<"event-entry", TMetadata>, profiles?: TicketProfileRegistry) {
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
>(
  document: MajikTicketDocument<P, TMetadata>,
): MajikTicketDocument<P, TMetadata> {
  const data = document.toData();
  switch (data.profile.id) {
    case TICKET_PROFILE_IDS.EVENT_ENTRY:
      return new EventTicket<TMetadata>(data as unknown as TicketDocumentData<"event-entry", TMetadata>) as unknown as MajikTicketDocument<P, TMetadata>;
    case TICKET_PROFILE_IDS.QUEUE:
      return new QueueTicket<TMetadata>(data as unknown as TicketDocumentData<"queue", TMetadata>) as unknown as MajikTicketDocument<P, TMetadata>;
    case TICKET_PROFILE_IDS.BOARDING:
      return new BoardingPass<TMetadata>(data as unknown as TicketDocumentData<"boarding", TMetadata>) as unknown as MajikTicketDocument<P, TMetadata>;
    case TICKET_PROFILE_IDS.RESERVATION:
      return new ReservationTicket<TMetadata>(data as unknown as TicketDocumentData<"reservation", TMetadata>) as unknown as MajikTicketDocument<P, TMetadata>;
    case TICKET_PROFILE_IDS.CLAIM:
      return new ClaimTicket<TMetadata>(data as unknown as TicketDocumentData<"claim", TMetadata>) as unknown as MajikTicketDocument<P, TMetadata>;
    case TICKET_PROFILE_IDS.ACCESS_PASS:
      return new AccessPass<TMetadata>(data as unknown as TicketDocumentData<"access-pass", TMetadata>) as unknown as MajikTicketDocument<P, TMetadata>;
    default:
      return document;
  }
}
