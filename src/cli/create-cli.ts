import { Command } from "commander";
import { MAJIK_TICKET_ERROR } from "../errors/errors.js";
import type { TicketCliHandlers, TicketCliIO, TicketCliOperation } from "./types.js";
import { TICKET_CLI_EXIT_CODE } from "./types.js";

const defaultIO: TicketCliIO = {
  stdout: (line) => console.log(line),
  stderr: (line) => console.error(line),
  setExitCode: (code) => { process.exitCode = code; },
};

/**
 * Build the Commander command shell. Missing operation handlers produce an
 * explicit not-implemented result, never a success-shaped response or file.
 */
export function createMajikTicketCli(options: {
  readonly handlers?: TicketCliHandlers;
  readonly io?: TicketCliIO;
} = {}): Command {
  const handlers = options.handlers ?? {};
  const io = options.io ?? defaultIO;
  const program = new Command()
    .name("mjktix")
    .description("MajikTicket protocol and ticket operations")
    .showHelpAfterError()
    .exitOverride();

  const run = async (operation: TicketCliOperation, args: readonly string[]): Promise<void> => {
    const handler = handlers[operation];
    if (!handler) {
      io.stdout(JSON.stringify({
        status: "not_implemented",
        operation,
        code: MAJIK_TICKET_ERROR.OPERATION_NOT_IMPLEMENTED,
      }));
      io.setExitCode?.(TICKET_CLI_EXIT_CODE.NOT_IMPLEMENTED);
      return;
    }
    try {
      const result = await handler({ operation, args });
      io.stdout(JSON.stringify({ status: "completed", operation, result }));
    } catch (error) {
      const message = error instanceof Error ? error.message : "Operation failed.";
      io.stderr(JSON.stringify({ status: "error", operation, message }));
      io.setExitCode?.(TICKET_CLI_EXIT_CODE.FAILED);
    }
  };

  const draft = program.command("draft").description("Draft and validate ticket requests");
  draft.command("validate <input>").action((input: string) => run("draft.validate", [input]));
  draft.command("inspect <input>").action((input: string) => run("draft.inspect", [input]));

  program.command("issue <draft>").description("Issue a ticket").action((draftPath: string) => run("issue", [draftPath]));
  program.command("cosign <ticket>").description("Collect an additional signer proof").action((ticketPath: string) => run("cosign", [ticketPath]));
  program.command("finalize <ticket>").description("Finalize a pending ticket").action((ticketPath: string) => run("finalize", [ticketPath]));
  program.command("inspect <ticket>").description("Inspect untrusted ticket claims").action((ticketPath: string) => run("inspect", [ticketPath]));
  program.command("verify <ticket>").description("Verify a ticket against local trust").action((ticketPath: string) => run("verify", [ticketPath]));
  program.command("redeem <ticket>").description("Redeem a previously verified ticket").action((ticketPath: string) => run("redeem", [ticketPath]));

  const ledger = program.command("ledger").description("Inspect and export redemption ledgers");
  ledger.command("inspect <store>").action((storePath: string) => run("ledger.inspect", [storePath]));
  ledger.command("export <store>").action((storePath: string) => run("ledger.export", [storePath]));

  const authority = program.command("authority").description("Manage locally provisioned authority trust");
  const trust = authority.command("trust").description("Inspect or import authority trust material");
  trust.command("inspect <bundle>").action((bundlePath: string) => run("authority.trust.inspect", [bundlePath]));
  trust.command("import <bundle>").action((bundlePath: string) => run("authority.trust.import", [bundlePath]));

  return program;
}
