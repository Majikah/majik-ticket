import { MajikTicketFactory, type MajikTicketFactoryOptions } from "./services/factory.js";
import { createDefaultTicketProfileRegistry, type TicketProfileRegistry } from "./profiles/registry.js";
import { MajikTicketV1Protocol } from "./protocol/v1/handler.js";
import { TicketProtocolDispatcher } from "./protocol/dispatcher.js";
import { TicketProtocolRegistry } from "./protocol/registry.js";
import type { TicketProtocolDescriptor, TicketProtocolHandler } from "./protocol/types.js";
import type { TicketDraftInput, TicketMetadata } from "./domain/types.js";
import type { TicketProfileId } from "./domain/profiles.js";
import { MajikTicketIssuer } from "./services/issuer.js";
import { MajikTicketVerifier } from "./services/verifier.js";
import { MajikTicketRedeemer } from "./services/redeemer.js";
import type { MajikTicketDocument } from "./domain/ticket-document.js";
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
    V extends number = number,
  >(
    input: TicketDraftInput<P, TMetadata, V>,
  ) {
    return this.#factory.createDraft(input);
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
