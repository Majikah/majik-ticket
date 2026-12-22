/** CLI operation identifiers; each command delegates to an injected handler. */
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

/** Input passed from Commander to an application-provided operation handler. */
export interface TicketCliActionInput {
  readonly operation: TicketCliOperation;
  readonly args: readonly string[];
}

/** Injected command behavior; Phase 1 deliberately supplies no signing/verify implementation. */
export type TicketCliHandler = (
  input: TicketCliActionInput,
) => Promise<unknown> | unknown;

/** Handlers may be supplied incrementally by a consuming application. */
export type TicketCliHandlers = Partial<Record<TicketCliOperation, TicketCliHandler>>;

/** I/O port keeps command routing testable without intercepting process streams. */
export interface TicketCliIO {
  stdout(line: string): void;
  stderr(line: string): void;
  setExitCode?(code: number): void;
}

/** Stable CLI exit-code contract documented by the CLI reference. */
export const TICKET_CLI_EXIT_CODE = Object.freeze({
  SUCCESS: 0,
  FAILED: 1,
  USAGE: 2,
  NOT_IMPLEMENTED: 3,
} as const);
