#!/usr/bin/env node
import { loadTicketCliHostFromEnvironment } from "./host-loader.js";
import { createMajikTicketCli, reportTicketCliError } from "./create-cli.js";
import type { TicketCliHost } from "./types.js";

async function main(): Promise<void> {
  let host: TicketCliHost | undefined;
  try {
    host = await loadTicketCliHostFromEnvironment();
  } catch (error) {
    reportTicketCliError(error);
    return;
  }

  const program = createMajikTicketCli({ host });
  try {
    await program.parseAsync(process.argv);
  } catch (error) {
    reportTicketCliError(error);
  }
}

void main();
