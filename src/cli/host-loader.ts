import { pathToFileURL } from "node:url";
import { isAbsolute, resolve } from "node:path";
import type { TicketCliHost, TicketCliHostModule } from "./types.js";

/** Environment variable containing the operator-owned local CLI provider-module path. */
export const TICKET_CLI_PROVIDER_ENV = "MAJIK_TICKET_CLI_PROVIDER";

/**
 * Load an operator-owned local ESM module that composes MajikTicket services.
 * Remote URLs and package specifiers are intentionally not accepted.
 */
export async function loadTicketCliHostFromEnvironment(
  environment: NodeJS.ProcessEnv = process.env,
): Promise<TicketCliHost | undefined> {
  const configuredPath = environment[TICKET_CLI_PROVIDER_ENV];
  if (configuredPath === undefined || configuredPath.length === 0) return undefined;
  if (
    configuredPath.trim() !== configuredPath ||
    !/\.(?:mjs|js)$/i.test(configuredPath) ||
    configuredPath.includes("://")
  ) {
    throw new TypeError(
      `${TICKET_CLI_PROVIDER_ENV} must be a local .mjs or .js provider-module path.`,
    );
  }

  const modulePath = isAbsolute(configuredPath)
    ? configuredPath
    : resolve(process.cwd(), configuredPath);
  const moduleUrl = pathToFileURL(modulePath).href;
  const loaded = await import(moduleUrl) as Partial<TicketCliHostModule>;
  if (typeof loaded.createMajikTicketCliHost !== "function") {
    throw new TypeError(
      "The CLI provider module must export createMajikTicketCliHost().",
    );
  }

  const host = await loaded.createMajikTicketCliHost();
  if (
    !host ||
    typeof host.createSdk !== "function" ||
    typeof host.resolveVerificationContext !== "function"
  ) {
    throw new TypeError(
      "createMajikTicketCliHost() must return createSdk() and resolveVerificationContext() functions.",
    );
  }
  return host as TicketCliHost;
}
