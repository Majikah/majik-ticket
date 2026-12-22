#!/usr/bin/env node
import { createMajikTicketCli } from "./create-cli.js";

void createMajikTicketCli().parseAsync(process.argv).catch((error: unknown) => {
  const message = error instanceof Error ? error.message : "CLI failed.";
  console.error(message);
  process.exitCode = 1;
});
