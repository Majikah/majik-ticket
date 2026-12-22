import type { TicketId } from "../identity/ids.js";
import { deepFreeze } from "../validation/common.js";
import { validateTicketDocumentData } from "../validation/ticket.js";
import type {
  FinalizedTicketData,
  TicketDocumentData,
} from "./types.js";
import type { TicketProfileDataFor, TicketProfileId } from "./profiles.js";
import { TICKET_PROFILE_IDS } from "./profiles.js";
import { createDefaultTicketProfileRegistry, type TicketProfileRegistry } from "../profiles/registry.js";

/**
 * Immutable parsed ticket document. Parsing does not establish authenticity:
 * every instance starts unverified and requires an independent verifier.
 */
export class MajikTicketDocument<P extends TicketProfileId = TicketProfileId> {
  readonly #data: TicketDocumentData<P>;

  constructor(
    data: TicketDocumentData<P>,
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
    this.#data = deepFreeze(data) as TicketDocumentData<P>;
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
  get metadata() { return this.#data.metadata; }
  get proofs() { return this.#data.proofs; }
  get transferPolicy() { return this.#data.transferPolicy; }
  get authorityContext() { return this.#data.authorityContext; }
  get supersedes() { return this.#data.supersedes; }
  /** Always unverified at the document-model layer. */
  get trustState(): "unverified" { return "unverified"; }

  /** Read-only logical view. This is not a canonical wire serialization. */
  toData(): TicketDocumentData<P> {
    return this.#data;
  }
}

/**
 * Structurally finalized document. Its cryptographic authenticity and current
 * eligibility still have to be established by MajikTicketVerifier.
 */
export class FinalizedTicket<P extends TicketProfileId = TicketProfileId>
  extends MajikTicketDocument<P> {
  constructor(
    data: FinalizedTicketData<P>,
    profiles: TicketProfileRegistry = createDefaultTicketProfileRegistry(),
  ) {
    super(data, undefined, profiles, true);
  }

  override get proofs() {
    return super.proofs!;
  }
}

/** Event-specific typed view over the common ticket document. */
export class EventTicket extends MajikTicketDocument<"event-entry"> {
  constructor(data: TicketDocumentData<"event-entry">, profiles?: TicketProfileRegistry) {
    super(data, TICKET_PROFILE_IDS.EVENT_ENTRY, profiles);
  }
  get eventId() { return this.profileData.eventId; }
  get scheduleRevisionAtIssue() { return this.profileData.scheduleRevisionAtIssue; }
}

/** Queue-specific typed view over the common ticket document. */
export class QueueTicket extends MajikTicketDocument<"queue"> {
  constructor(data: TicketDocumentData<"queue">, profiles?: TicketProfileRegistry) {
    super(data, TICKET_PROFILE_IDS.QUEUE, profiles);
  }
}

/** Boarding-specific typed view over the common ticket document. */
export class BoardingPass extends MajikTicketDocument<"boarding"> {
  constructor(data: TicketDocumentData<"boarding">, profiles?: TicketProfileRegistry) {
    super(data, TICKET_PROFILE_IDS.BOARDING, profiles);
  }
}

/** Reservation-specific typed view over the common ticket document. */
export class ReservationTicket extends MajikTicketDocument<"reservation"> {
  constructor(data: TicketDocumentData<"reservation">, profiles?: TicketProfileRegistry) {
    super(data, TICKET_PROFILE_IDS.RESERVATION, profiles);
  }
}

/** Claim-stub typed view over the common ticket document. */
export class ClaimTicket extends MajikTicketDocument<"claim"> {
  constructor(data: TicketDocumentData<"claim">, profiles?: TicketProfileRegistry) {
    super(data, TICKET_PROFILE_IDS.CLAIM, profiles);
  }
}

/** Facility access typed view over the common ticket document. */
export class AccessPass extends MajikTicketDocument<"access-pass"> {
  constructor(data: TicketDocumentData<"access-pass">, profiles?: TicketProfileRegistry) {
    super(data, TICKET_PROFILE_IDS.ACCESS_PASS, profiles);
  }
}

/** Project a common parsed document into its built-in profile subclass. */
export function projectTicketProfile(
  document: MajikTicketDocument,
): MajikTicketDocument {
  const data = document.toData();
  switch (data.profile.id) {
    case TICKET_PROFILE_IDS.EVENT_ENTRY:
      return new EventTicket(data as TicketDocumentData<"event-entry">);
    case TICKET_PROFILE_IDS.QUEUE:
      return new QueueTicket(data as TicketDocumentData<"queue">);
    case TICKET_PROFILE_IDS.BOARDING:
      return new BoardingPass(data as TicketDocumentData<"boarding">);
    case TICKET_PROFILE_IDS.RESERVATION:
      return new ReservationTicket(data as TicketDocumentData<"reservation">);
    case TICKET_PROFILE_IDS.CLAIM:
      return new ClaimTicket(data as TicketDocumentData<"claim">);
    case TICKET_PROFILE_IDS.ACCESS_PASS:
      return new AccessPass(data as TicketDocumentData<"access-pass">);
    default:
      return document;
  }
}
