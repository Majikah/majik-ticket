import { MajikTicketFactory, type MajikTicketFactoryOptions } from "./services/factory.js";
import { createDefaultTicketProfileRegistry, type TicketProfileRegistry } from "./profiles/registry.js";
import { MajikTicketV1Protocol } from "./protocol/v1/handler.js";
import { TicketProtocolDispatcher } from "./protocol/dispatcher.js";
import { TicketProtocolRegistry } from "./protocol/registry.js";
import type { TicketProtocolDescriptor, TicketProtocolHandler } from "./protocol/types.js";
import type { TicketDraftInput } from "./domain/types.js";
import type { TicketProfileId } from "./domain/profiles.js";
import type { MajikTicketDocument } from "./domain/ticket-document.js";

/** Construction options for the protocol-aware public MajikTicket façade. */
export interface MajikTicketOptions {
  readonly protocols?: readonly TicketProtocolHandler[];
  readonly profiles?: TicketProfileRegistry;
  readonly factory?: MajikTicketFactory;
  readonly factoryOptions?: MajikTicketFactoryOptions;
}

/**
 * Public protocol-aware orchestrator.
 *
 * It creates validated drafts and detects the declared MJKTIX protocol version
 * before delegating parsing/serialization to one exact handler. It never tries
 * an older protocol after a newer handler fails. The default registry contains
 * only the V1 contract handler; its parser/serializer are intentionally
 * unimplemented until Phase 2.
 */
export class MajikTicket {
  static readonly format = "MJKTIX" as const;
  static readonly currentProtocolVersion = 1 as const;

  readonly #profiles: TicketProfileRegistry;
  readonly #protocols: TicketProtocolRegistry;
  readonly #dispatcher: TicketProtocolDispatcher;
  readonly #factory: MajikTicketFactory;

  constructor(options: MajikTicketOptions = {}) {
    this.#profiles = options.profiles ?? createDefaultTicketProfileRegistry();
    this.#protocols = new TicketProtocolRegistry(
      options.protocols ?? [new MajikTicketV1Protocol()],
    );
    this.#dispatcher = new TicketProtocolDispatcher(this.#protocols);
    this.#factory = options.factory ?? new MajikTicketFactory({
      ...options.factoryOptions,
      profiles: this.#profiles,
    });
  }

  /** Access the profile registry used to validate draft/profile claims. */
  get profiles(): TicketProfileRegistry {
    return this.#profiles;
  }

  /** List the exact protocol handlers registered on this instance. */
  get protocols(): readonly TicketProtocolDescriptor[] {
    return this.#protocols.list();
  }

  /** Register another isolated protocol version; duplicate versions are rejected. */
  registerProtocol(handler: TicketProtocolHandler): this {
    this.#protocols.register(handler);
    return this;
  }

  /** Create an unsigned validated draft and assign its UUIDv4 ticket ID. */
  createDraft<P extends TicketDraftInput["profile"]["id"]>(
    input: TicketDraftInput<P>,
  ) {
    return this.#factory.createDraft(input);
  }

  /** Detect the declared protocol without attempting parser fallback. */
  detectProtocol(input: unknown): TicketProtocolDescriptor {
    return this.#dispatcher.detect(input);
  }

  /** Parse only through the detected protocol. The Phase 1 V1 parser is a contract stub. */
  parse(input: unknown): Promise<MajikTicketDocument> {
    return this.#dispatcher.parse(input);
  }

  /** Serialize through the document's exact protocol handler. */
  serialize(document: MajikTicketDocument): Promise<Uint8Array> {
    return this.#dispatcher.serialize(document);
  }
}
