import { MajikTicketFactory, type MajikTicketFactoryOptions } from "./services/factory.js";
import { createDefaultTicketProfileRegistry, type TicketProfileRegistry } from "./profiles/registry.js";
import { MajikTicketV1Protocol } from "./protocol/v1/handler.js";
import { TicketProtocolDispatcher } from "./protocol/dispatcher.js";
import { TicketProtocolRegistry } from "./protocol/registry.js";
import type { TicketProtocolDescriptor, TicketProtocolHandler } from "./protocol/types.js";
import type {
  EventAttendanceDraftInput,
  TicketDraftInput,
  TicketMetadata,
  TicketProfileDraftInput,
} from "./domain/types.js";
import type { EventAttendanceMode, TicketProfileId } from "./domain/profiles.js";
import { MajikTicketIssuer } from "./services/issuer.js";
import { MajikTicketVerifier } from "./services/verifier.js";
import { MajikTicketRedeemer } from "./services/redeemer.js";
import type { MajikTicketDocument } from "./domain/ticket-document.js";
import type { MajikTicketDraft } from "./domain/draft.js";
import type { PendingTicket } from "./domain/proofs.js";
import { parseStrictJsonText } from "./validation/strict-json.js";

/** Construction options for the protocol-aware public MajikTicket façade. */
export interface MajikTicketOptions {
  readonly protocols?: readonly TicketProtocolHandler[];
  readonly profiles?: TicketProfileRegistry;
  readonly factory?: MajikTicketFactory;
  readonly factoryOptions?: MajikTicketFactoryOptions;
  readonly issuer?: MajikTicketIssuer;
  readonly verifier?: MajikTicketVerifier;
  /** A redeemer is available only when the application supplies a durable store-backed instance. */
  readonly redeemer?: MajikTicketRedeemer;
}

/**
 * Public protocol-aware orchestrator.
 *
 * It creates validated drafts and detects the declared MJKTIX protocol and
 * container versions before delegating parsing/serialization to one exact
 * handler. It never retries another protocol or container after a failure.
 * The default registry includes the strict MJKTIX V1 CBOR parser/serializer;
 * cryptographic issuance and verification remain separate lifecycle phases.
 */
export class MajikTicket {
  static readonly format = "MJKTIX" as const;
  static readonly currentProtocolVersion = 1 as const;

  readonly #profiles: TicketProfileRegistry;
  readonly #protocols: TicketProtocolRegistry;
  readonly #dispatcher: TicketProtocolDispatcher;
  readonly #factory: MajikTicketFactory;

  /** Issuance façade; operations require an injected Phase 3 implementation. */
  readonly issuer: MajikTicketIssuer;
  /** Stateless verification façade; operations require an injected Phase 4 implementation. */
  readonly verifier: MajikTicketVerifier;
  /** Stateful redemption façade; present only when an application supplies a store. */
  readonly redeemer?: MajikTicketRedeemer;

  /** Create an SDK instance with optional custom profiles and lifecycle services. */
  constructor(options: MajikTicketOptions = {}) {
    this.#profiles = options.profiles ?? createDefaultTicketProfileRegistry();
    this.#protocols = new TicketProtocolRegistry(
      options.protocols ?? [new MajikTicketV1Protocol(this.#profiles)],
    );
    this.#dispatcher = new TicketProtocolDispatcher(this.#protocols);
    this.#factory = options.factory ?? new MajikTicketFactory({
      ...options.factoryOptions,
      profiles: this.#profiles,
    });
    this.issuer = options.issuer ?? new MajikTicketIssuer();
    this.verifier = options.verifier ?? new MajikTicketVerifier();
    this.redeemer = options.redeemer;
  }

  /** Access the profile registry used to validate draft/profile claims. */
  get profiles(): TicketProfileRegistry {
    return this.#profiles;
  }

  /** List the exact protocol handlers registered on this instance. */
  get protocols(): readonly TicketProtocolDescriptor[] {
    return this.#protocols.list();
  }

  /** Register another isolated protocol/container tuple; duplicate tuples are rejected. */
  registerProtocol(handler: TicketProtocolHandler): this {
    this.#protocols.register(handler);
    return this;
  }

  /** Create an unsigned validated draft and assign its UUIDv4 ticket ID. */
  createDraft<
    P extends TicketProfileId,
    TMetadata extends TicketMetadata = TicketMetadata,
  >(
    input: TicketDraftInput<P, TMetadata>,
  ) {
    return this.#factory.createDraft(input);
  }

  /**
   * Create a validated draft for one built-in profile. Profile descriptors
   * are selected here; the configured factory and registry remain authoritative.
   */
  #createProfileDraft<
    P extends TicketProfileId,
    TMetadata extends TicketMetadata = TicketMetadata,
  >(
    profileId: P,
    input: TicketProfileDraftInput<P, TMetadata>,
  ): MajikTicketDraft<P, TMetadata> {
    return this.#factory.createDraft<P, TMetadata>({
      ...input,
      profile: { id: profileId, version: 1 },
    });
  }

  /** Create an event-entry@1 draft with legacy or complete entitlement claims. */
  createEventDraft<TMetadata extends TicketMetadata = TicketMetadata>(
    input: TicketProfileDraftInput<"event-entry", TMetadata>,
  ): MajikTicketDraft<"event-entry", TMetadata> {
    return this.#createProfileDraft("event-entry", input);
  }

  /** Create a queue@1 draft without supplying its profile descriptor. */
  createQueueDraft<TMetadata extends TicketMetadata = TicketMetadata>(
    input: TicketProfileDraftInput<"queue", TMetadata>,
  ): MajikTicketDraft<"queue", TMetadata> {
    return this.#createProfileDraft("queue", input);
  }

  /** Create a boarding@1 draft without supplying its profile descriptor. */
  createBoardingPassDraft<TMetadata extends TicketMetadata = TicketMetadata>(
    input: TicketProfileDraftInput<"boarding", TMetadata>,
  ): MajikTicketDraft<"boarding", TMetadata> {
    return this.#createProfileDraft("boarding", input);
  }

  /** Create a reservation@1 draft without supplying its profile descriptor. */
  createReservationDraft<TMetadata extends TicketMetadata = TicketMetadata>(
    input: TicketProfileDraftInput<"reservation", TMetadata>,
  ): MajikTicketDraft<"reservation", TMetadata> {
    return this.#createProfileDraft("reservation", input);
  }

  /** Create a claim@1 draft without supplying its profile descriptor. */
  createClaimDraft<TMetadata extends TicketMetadata = TicketMetadata>(
    input: TicketProfileDraftInput<"claim", TMetadata>,
  ): MajikTicketDraft<"claim", TMetadata> {
    return this.#createProfileDraft("claim", input);
  }

  /** Create an access-pass@1 draft without supplying its profile descriptor. */
  createAccessPassDraft<TMetadata extends TicketMetadata = TicketMetadata>(
    input: TicketProfileDraftInput<"access-pass", TMetadata>,
  ): MajikTicketDraft<"access-pass", TMetadata> {
    return this.#createProfileDraft("access-pass", input);
  }

  #createEventAttendanceDraft<TMetadata extends TicketMetadata>(
    attendanceMode: EventAttendanceMode,
    input: EventAttendanceDraftInput<TMetadata>,
  ): MajikTicketDraft<"event-entry", TMetadata> {
    return this.#createProfileDraft("event-entry", {
      ...input,
      profileData: { ...input.profileData, attendanceMode },
    });
  }

  /** Create an event-entry@1 draft with signed in-person attendance mode. */
  createInPersonEventDraft<TMetadata extends TicketMetadata = TicketMetadata>(
    input: EventAttendanceDraftInput<TMetadata>,
  ): MajikTicketDraft<"event-entry", TMetadata> {
    return this.#createEventAttendanceDraft("in-person", input);
  }

  /** Create an event-entry@1 draft with signed online attendance mode. */
  createOnlineEventDraft<TMetadata extends TicketMetadata = TicketMetadata>(
    input: EventAttendanceDraftInput<TMetadata>,
  ): MajikTicketDraft<"event-entry", TMetadata> {
    return this.#createEventAttendanceDraft("online", input);
  }

  /** Create an event-entry@1 draft with signed hybrid attendance mode. */
  createHybridEventDraft<TMetadata extends TicketMetadata = TicketMetadata>(
    input: EventAttendanceDraftInput<TMetadata>,
  ): MajikTicketDraft<"event-entry", TMetadata> {
    return this.#createEventAttendanceDraft("hybrid", input);
  }

  #issueProfileDraft<P extends TicketProfileId, TMetadata extends TicketMetadata>(
    draft: MajikTicketDraft<P, TMetadata>,
  ): Promise<PendingTicket> {
    // MajikTicketDraft's private snapshot makes profile-specialized instances
    // invariant. The issuer consumes the common runtime draft contract only.
    return this.issuer.issue(draft as unknown as MajikTicketDraft);
  }

  /** Create an event-entry draft and begin the configured issuance workflow. */
  async issueEvent<TMetadata extends TicketMetadata = TicketMetadata>(
    input: TicketProfileDraftInput<"event-entry", TMetadata>,
  ): Promise<PendingTicket> {
    return this.#issueProfileDraft(this.createEventDraft(input));
  }

  /** Create a queue draft and begin the configured issuance workflow. */
  async issueQueue<TMetadata extends TicketMetadata = TicketMetadata>(
    input: TicketProfileDraftInput<"queue", TMetadata>,
  ): Promise<PendingTicket> {
    return this.#issueProfileDraft(this.createQueueDraft(input));
  }

  /** Create a boarding-pass draft and begin the configured issuance workflow. */
  async issueBoardingPass<TMetadata extends TicketMetadata = TicketMetadata>(
    input: TicketProfileDraftInput<"boarding", TMetadata>,
  ): Promise<PendingTicket> {
    return this.#issueProfileDraft(this.createBoardingPassDraft(input));
  }

  /** Create a reservation draft and begin the configured issuance workflow. */
  async issueReservation<TMetadata extends TicketMetadata = TicketMetadata>(
    input: TicketProfileDraftInput<"reservation", TMetadata>,
  ): Promise<PendingTicket> {
    return this.#issueProfileDraft(this.createReservationDraft(input));
  }

  /** Create a claim draft and begin the configured issuance workflow. */
  async issueClaim<TMetadata extends TicketMetadata = TicketMetadata>(
    input: TicketProfileDraftInput<"claim", TMetadata>,
  ): Promise<PendingTicket> {
    return this.#issueProfileDraft(this.createClaimDraft(input));
  }

  /** Create an access-pass draft and begin the configured issuance workflow. */
  async issueAccessPass<TMetadata extends TicketMetadata = TicketMetadata>(
    input: TicketProfileDraftInput<"access-pass", TMetadata>,
  ): Promise<PendingTicket> {
    return this.#issueProfileDraft(this.createAccessPassDraft(input));
  }

  /** Create an in-person event draft and begin the configured issuance workflow. */
  async issueInPersonEvent<TMetadata extends TicketMetadata = TicketMetadata>(
    input: EventAttendanceDraftInput<TMetadata>,
  ): Promise<PendingTicket> {
    return this.#issueProfileDraft(this.createInPersonEventDraft(input));
  }

  /** Create an online event draft and begin the configured issuance workflow. */
  async issueOnlineEvent<TMetadata extends TicketMetadata = TicketMetadata>(
    input: EventAttendanceDraftInput<TMetadata>,
  ): Promise<PendingTicket> {
    return this.#issueProfileDraft(this.createOnlineEventDraft(input));
  }

  /** Create a hybrid event draft and begin the configured issuance workflow. */
  async issueHybridEvent<TMetadata extends TicketMetadata = TicketMetadata>(
    input: EventAttendanceDraftInput<TMetadata>,
  ): Promise<PendingTicket> {
    return this.#issueProfileDraft(this.createHybridEventDraft(input));
  }

  /** Detect the declared protocol without attempting parser fallback. */
  detectProtocol(input: unknown): TicketProtocolDescriptor {
    return this.#dispatcher.detect(input);
  }

  /** Parse one binary ticket using its exact format/protocol/container version tuple. */
  parse(input: Uint8Array | ArrayBuffer): Promise<MajikTicketDocument> {
    return this.#dispatcher.parse(input);
  }

  /** Parse a JSON-compatible ticket object through its exact V1 protocol/container tuple. */
  parseJSON(input: unknown): MajikTicketDocument {
    return this.#dispatcher.parseJSON(input);
  }

  /** Parse strict JSON text, rejecting duplicate object keys and unsupported JSON values. */
  parseJSONText(text: string): MajikTicketDocument {
    return this.#dispatcher.parseJSON(parseStrictJsonText(text));
  }

  /** Produce a JSON-compatible inspection object; this is not canonical .mjktix serialization. */
  serializeJSON(document: MajikTicketDocument, containerVersion?: number): unknown {
    return this.#dispatcher.serializeJSON(document, containerVersion);
  }

  /** Serialize through the document protocol and its sole registered container version. */
  serialize(document: MajikTicketDocument, containerVersion?: number): Promise<Uint8Array> {
    return this.#dispatcher.serialize(document, containerVersion);
  }
}
