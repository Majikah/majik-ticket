import type { MajikTicket } from "../core/majik-ticket.js";
import type { MajikTicketDocument } from "../core/domain/ticket-document.js";
import type { TicketVerificationContext } from "../core/services/verifier.js";
import type { VerifierId } from "../core/identity/ids.js";

/** CLI operations supported by the public command surface. */
export type TicketCliOperation =
  | "draft.validate"
  | "draft.inspect"
  | "issue"
  | "cosign"
  | "finalize"
  | "inspect"
  | "verify"
  | "redeem"
  | "ledger.inspect"
  | "ledger.export"
  | "authority.trust.inspect"
  | "authority.trust.import";

/** Non-secret references resolved by an application-owned local key provider. */
export interface TicketCliKeyReferences {
  readonly authorityKeyRef?: string;
  readonly issuerKeyRef?: string;
  readonly signerKeyRef?: string;
  readonly receiptKeyRef?: string;
}

/**
 * Host integration for the Node CLI.
 *
 * The host resolves opaque key references through its local Majik Key/keychain
 * integration and returns the same MajikTicket facade used by TypeScript apps.
 * It is responsible for configuring independently trusted resolvers, clocks,
 * issuance providers, durable redemption storage, and receipt signers.
 */
export interface TicketCliHost {
  createSdk(keyReferences: TicketCliKeyReferences): Promise<MajikTicket> | MajikTicket;
  /** Must obtain caller/event/holder context from authenticated local state. */
  resolveVerificationContext(
    ticket: MajikTicketDocument,
  ): Promise<TicketVerificationContext> | TicketVerificationContext;
  /** Stable identity of this scanner/verifier installation, not caller input. */
  readonly verifierId?: VerifierId;
}

/** Contract exported by an operator-owned CLI provider module. */
export interface TicketCliHostModule {
  createMajikTicketCliHost(): Promise<TicketCliHost> | TicketCliHost;
}

/** Input passed to optional host-specific command handlers. */
export interface TicketCliActionInput {
  readonly operation: TicketCliOperation;
  readonly args: readonly string[];
  readonly options: Readonly<Record<string, string | boolean | undefined>>;
}

/** Extension point for operations that require deployment-specific behavior. */
export type TicketCliHandler = (
  input: TicketCliActionInput,
) => Promise<unknown> | unknown;

/** Optional handlers for workflows not yet supplied by the core CLI. */
export type TicketCliHandlers = Partial<Record<TicketCliOperation, TicketCliHandler>>;

/** File boundary makes CLI workflows testable without touching the real filesystem. */
export interface TicketCliFileSystem {
  readFile(path: string): Promise<Uint8Array>;
  /** Must fail rather than overwrite an existing output file. */
  writeFileExclusive(path: string, data: Uint8Array): Promise<void>;
  /** Atomically replace a file using a same-directory temporary file. */
  writeFileAtomic?(path: string, data: Uint8Array): Promise<void>;
  /** Serialize read/modify/write operations for one issuance-session path. */
  withExclusiveLock?<T>(path: string, operation: () => Promise<T>): Promise<T>;
  /** Remove a file after a replacement artifact has been durably committed. */
  removeFile?(path: string): Promise<void>;
}

/** Output boundary keeps command behavior testable without intercepting process streams. */
export interface TicketCliIO {
  stdout(line: string): void;
  stderr(line: string): void;
  setExitCode?(code: number): void;
}

/** Stable CLI exit-code contract. */
export const TICKET_CLI_EXIT_CODE = Object.freeze({
  SUCCESS: 0,
  FAILED: 1,
  USAGE: 2,
  NOT_IMPLEMENTED: 3,
} as const);
