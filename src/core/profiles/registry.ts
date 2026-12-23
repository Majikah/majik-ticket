import { UnsupportedProfileError, MajikTicketError, MAJIK_TICKET_ERROR } from "../errors/errors.js";
import type { TicketProfileDescriptor, TicketProfileId } from "../domain/profiles.js";
import {
  validateAccessPassProfileData,
  validateBoardingPassProfileData,
  validateClaimTicketProfileData,
  validateEventTicketProfileData,
  validateEventTicketProfileDataV2,
  validateQueueTicketProfileData,
  validateReservationTicketProfileData,
} from "../validation/profiles.js";
import { TICKET_PROFILE_IDS } from "../domain/profiles.js";

/** Validator and typed projection metadata for one ticket profile/version. */
export interface TicketProfileHandler<P extends TicketProfileId = TicketProfileId> {
  readonly id: P;
  readonly version: number;
  validate(data: unknown): void;
}

/** Registry for built-in and application-defined profile validators. */
export class TicketProfileRegistry {
  readonly #handlers = new Map<string, TicketProfileHandler>();

  /** Register one unique profile/version pair. */
  register<P extends TicketProfileId>(handler: TicketProfileHandler<P>): this {
    if (!handler || typeof handler.id !== "string" || !Number.isSafeInteger(handler.version) || handler.version <= 0) {
      throw new MajikTicketError(MAJIK_TICKET_ERROR.INVALID_PROFILE_DATA, "Profile handler metadata is invalid.");
    }
    const key = this.#key(handler.id, handler.version);
    if (this.#handlers.has(key)) {
      throw new MajikTicketError(
        MAJIK_TICKET_ERROR.PROFILE_REGISTRATION_CONFLICT,
        `Profile handler already registered: ${handler.id}@${handler.version}`,
        { details: { profileId: handler.id, version: handler.version } },
      );
    }
    this.#handlers.set(key, Object.freeze({
      id: handler.id,
      version: handler.version,
      validate: handler.validate,
    }));
    return this;
  }

  /** Return a registered handler or undefined without applying a fallback. */
  get<P extends TicketProfileId>(
    profile: TicketProfileDescriptor<P>,
  ): TicketProfileHandler<P> | undefined {
    return this.#handlers.get(this.#key(profile.id, profile.version)) as TicketProfileHandler<P> | undefined;
  }

  /** Validate known profile claims; unknown critical profiles fail closed. */
  validate(profile: TicketProfileDescriptor, data: unknown): void {
    const handler = this.get(profile);
    if (!handler) {
      if (profile.critical === false) return;
      throw new UnsupportedProfileError(profile.id, profile.version);
    }
    handler.validate(data);
  }

  /** List profile/version pairs in stable lexical order. */
  list(): readonly TicketProfileDescriptor[] {
    return Object.freeze(
      [...this.#handlers.values()]
        .map(({ id, version }) => Object.freeze({ id, version }))
        .sort((left, right) =>
          left.id === right.id ? left.version - right.version : left.id.localeCompare(right.id),
        ),
    );
  }

  #key(id: string, version: number): string {
    return `${id}\u0000${version}`;
  }
}

/** Create the default registry containing all six built-in ticket profiles. */
export function createDefaultTicketProfileRegistry(): TicketProfileRegistry {
  return new TicketProfileRegistry()
    .register({ id: TICKET_PROFILE_IDS.EVENT_ENTRY, version: 1, validate: validateEventTicketProfileData })
    .register({ id: TICKET_PROFILE_IDS.EVENT_ENTRY, version: 2, validate: validateEventTicketProfileDataV2 })
    .register({ id: TICKET_PROFILE_IDS.QUEUE, version: 1, validate: validateQueueTicketProfileData })
    .register({ id: TICKET_PROFILE_IDS.BOARDING, version: 1, validate: validateBoardingPassProfileData })
    .register({ id: TICKET_PROFILE_IDS.RESERVATION, version: 1, validate: validateReservationTicketProfileData })
    .register({ id: TICKET_PROFILE_IDS.CLAIM, version: 1, validate: validateClaimTicketProfileData })
    .register({ id: TICKET_PROFILE_IDS.ACCESS_PASS, version: 1, validate: validateAccessPassProfileData });
}
