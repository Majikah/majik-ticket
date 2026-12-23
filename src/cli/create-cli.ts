import { Command, CommanderError } from "commander";
import { open, readFile, rename, unlink } from "node:fs/promises";
import { randomUUID } from "node:crypto";
import { dirname, extname } from "node:path";
import { MajikTicket } from "../core/majik-ticket.js";
import { FinalizedTicket } from "../core/domain/ticket-document.js";
import type { FinalizedTicketData, TicketDraftInput } from "../core/domain/types.js";
import type { TicketRedemptionAttempt } from "../core/domain/results.js";
import { parseRedemptionId, parseSignerId } from "../core/identity/ids.js";
import { FileRedemptionStore } from "../adapters/file-redemption-store.js";
import { parseAuthorityTrustBundle } from "../core/protocol/v1/authority-records.js";
import { assertCanonicalUtcTimestamp } from "../core/validation/common.js";
import { parseStrictJsonText } from "../core/validation/strict-json.js";
import { MAJIK_TICKET_ERROR, MajikTicketError } from "../core/errors/errors.js";
import type {
  TicketCliFileSystem,
  TicketCliHandlers,
  TicketCliHost,
  TicketCliIO,
  TicketCliKeyReferences,
  TicketCliOperation,
} from "./types.js";
import { TICKET_CLI_EXIT_CODE } from "./types.js";

const DEFAULT_IO: TicketCliIO = {
  stdout: (line) => console.log(line),
  stderr: (line) => console.error(line),
  setExitCode: (code) => { process.exitCode = code; },
};

const DEFAULT_FILES: TicketCliFileSystem = {
  readFile: async (path) => Uint8Array.from(await readFile(path)),
  writeFileExclusive: async (path, data) => {
    const handle = await open(path, "wx", 0o600);
    try {
      await handle.writeFile(data);
      await handle.sync();
    } catch (error) {
      await handle.close().catch(() => undefined);
      await unlink(path).catch(() => undefined);
      throw error;
    }
    await handle.close();
  },
  writeFileAtomic: async (path, data) => {
    const temporaryPath = path + ".tmp-" + randomUUID();
    let handle: Awaited<ReturnType<typeof open>> | undefined;
    try {
      handle = await open(temporaryPath, "wx", 0o600);
      await handle.writeFile(data);
      await handle.sync();
      await handle.close();
      handle = undefined;
      await rename(temporaryPath, path);
      try {
        const directory = await open(dirname(path), "r");
        try { await directory.sync(); } finally { await directory.close(); }
      } catch {
        // Directory fsync is unavailable on some supported Windows filesystems.
      }
    } catch (error) {
      await handle?.close().catch(() => undefined);
      await unlink(temporaryPath).catch(() => undefined);
      throw error;
    }
  },
  withExclusiveLock: async <T>(path: string, operation: () => Promise<T>): Promise<T> => {
    const lockPath = path + ".lock";
    const deadline = Date.now() + 10_000;
    let handle: Awaited<ReturnType<typeof open>> | undefined;
    while (!handle) {
      try {
        handle = await open(lockPath, "wx", 0o600);
        await handle.writeFile(JSON.stringify({
          schema: "MJKTIX-CLI-SESSION-LOCK",
          version: 1,
          pid: process.pid,
          hostname: process.env.COMPUTERNAME ?? process.env.HOSTNAME ?? "unknown",
          createdAt: new Date().toISOString(),
        }) + "\n");
        await handle.sync();
      } catch (error) {
        if (handle) {
          await handle.close().catch(() => undefined);
          handle = undefined;
          await unlink(lockPath).catch(() => undefined);
        }
        if (!isExistingFile(error)) throw error;
        if (Date.now() >= deadline) {
          throw new Error(`Timed out waiting for issuance-session lock: ${lockPath}`);
        }
        await new Promise((resolve) => setTimeout(resolve, 25));
      }
    }
    try {
      return await operation();
    } finally {
      await handle.close();
      await unlink(lockPath).catch((error) => {
        if (!isMissingFile(error)) throw error;
      });
    }
  },
  removeFile: async (path) => {
    try {
      await unlink(path);
    } catch (error) {
      if (!isMissingFile(error)) throw error;
    }
  },
};

const OUTPUT_SCHEMA = "MJKTIX-CLI-RESULT" as const;

interface TicketCliEnvelope {
  readonly schema: typeof OUTPUT_SCHEMA;
  readonly version: 1;
  readonly status: "success" | "rejected" | "unavailable" | "error";
  readonly operation: TicketCliOperation | "usage";
  readonly data?: unknown;
  readonly error?: { readonly code: string; readonly message: string };
}

class CliUnavailableError extends Error {
  readonly code = MAJIK_TICKET_ERROR.OPERATION_NOT_IMPLEMENTED;
}

function asKeyReference(value: unknown, field: string): string {
  if (
    typeof value !== "string" ||
    !/^[a-z][a-z0-9+.-]{0,31}:[A-Za-z0-9][A-Za-z0-9._~/-]{0,255}$/.test(value)
  ) {
    throw new TypeError(
      `${field} must be an opaque provider reference such as "keychain:organizer-signing-key"; raw key material and secrets are not accepted.`,
    );
  }
  return value;
}

/** Validate a local provider reference; no key bytes or secret input is accepted. */
export function parseTicketCliKeyReference(value: unknown, field = "key reference"): string {
  return asKeyReference(value, field);
}

function envelope(
  status: TicketCliEnvelope["status"],
  operation: TicketCliEnvelope["operation"],
  fields: Pick<TicketCliEnvelope, "data" | "error"> = {},
): string {
  return JSON.stringify({ schema: OUTPUT_SCHEMA, version: 1, status, operation, ...fields });
}

function errorDetails(error: unknown): { code: string; message: string } {
  if (error instanceof MajikTicketError) return { code: error.code, message: error.message };
  if (error instanceof Error) {
    const code = "code" in error && typeof error.code === "string"
      ? error.code
      : "CLI_OPERATION_FAILED";
    return { code, message: error.message };
  }
  return { code: "CLI_OPERATION_FAILED", message: "The command failed with an unknown error." };
}

function asRecord(value: unknown): Record<string, unknown> {
  if (!value || typeof value !== "object" || Array.isArray(value)) {
    throw new TypeError("The JSON input must contain one object.");
  }
  return value as Record<string, unknown>;
}

function normalizeExtensionOptions(
  commandOptions: Readonly<Record<string, unknown>>,
): Readonly<Record<string, string | boolean | undefined>> {
  const normalized: Record<string, string | boolean | undefined> = {};
  for (const [key, value] of Object.entries(commandOptions)) {
    if (value !== undefined && typeof value !== "string" && typeof value !== "boolean") {
      throw new TypeError(`CLI option --${key} must be a string or boolean value.`);
    }
    normalized[key] = value;
  }
  return Object.freeze(normalized);
}

function parseStoredAttempt(text: string): TicketRedemptionAttempt {
  const value = asRecord(parseStrictJsonText(text));
  const keys = Object.keys(value).sort();
  if (keys.length !== 2 || keys[0] !== "redeemedAt" || keys[1] !== "redemptionId") {
    throw new TypeError("A redemption attempt file must contain only redemptionId and redeemedAt.");
  }
  const redemptionId = parseRedemptionId(value.redemptionId);
  if (typeof value.redeemedAt !== "string") {
    throw new TypeError("The redemption attempt file must contain a redeemedAt timestamp.");
  }
  assertCanonicalUtcTimestamp(value.redeemedAt, "attempt.redeemedAt");
  return Object.freeze({ redemptionId, redeemedAt: value.redeemedAt });
}

function isMissingFile(error: unknown): boolean {
  return !!error && typeof error === "object" && "code" in error && error.code === "ENOENT";
}

function isExistingFile(error: unknown): boolean {
  return !!error && typeof error === "object" && "code" in error && error.code === "EEXIST";
}

function requireSessionLock(
  files: TicketCliFileSystem,
): <T>(path: string, operation: () => Promise<T>) => Promise<T> {
  if (!files.withExclusiveLock) {
    throw new CliUnavailableError("Persistent issuance requires exclusive session locking from the CLI filesystem adapter.");
  }
  return <T>(path: string, operation: () => Promise<T>): Promise<T> =>
    files.withExclusiveLock!(path, operation);
}

function requireSessionAtomicWrite(
  files: TicketCliFileSystem,
): (path: string, data: Uint8Array) => Promise<void> {
  if (!files.writeFileAtomic) {
    throw new CliUnavailableError("Co-signing requires atomic session replacement from the CLI filesystem adapter.");
  }
  return (path, data) => files.writeFileAtomic!(path, data);
}

function requireSessionRemoveFile(
  files: TicketCliFileSystem,
): (path: string) => Promise<void> {
  if (!files.removeFile) {
    throw new CliUnavailableError("Finalization requires pending-session removal support from the CLI filesystem adapter.");
  }
  return (path) => files.removeFile!(path);
}

function encodeSession(session: unknown): Uint8Array {
  return new TextEncoder().encode(JSON.stringify(session, null, 2) + "\n");
}

async function loadOrCreateAttempt(
  files: TicketCliFileSystem,
  redeemer: NonNullable<MajikTicket["redeemer"]>,
  path: string,
): Promise<{ readonly attempt: TicketRedemptionAttempt; readonly source: "created" | "reused" }> {
  const readExisting = async () => {
    const bytes = await files.readFile(path);
    const text = new TextDecoder("utf-8", { fatal: true }).decode(bytes);
    return parseStoredAttempt(text);
  };

  try {
    return { attempt: await readExisting(), source: "reused" };
  } catch (error) {
    if (!isMissingFile(error)) throw error;
  }

  const attempt = redeemer.createAttempt();
  const encoded = new TextEncoder().encode(JSON.stringify(attempt) + "\n");
  try {
    await files.writeFileExclusive(path, encoded);
    return { attempt, source: "created" };
  } catch (error) {
    if (!isExistingFile(error)) throw error;
    return { attempt: await readExisting(), source: "reused" };
  }
}

/** Dependencies and host integrations used to construct the production CLI. */
export interface CreateMajikTicketCliOptions {
  readonly host?: TicketCliHost;
  readonly handlers?: TicketCliHandlers;
  readonly io?: TicketCliIO;
  readonly files?: TicketCliFileSystem;
}

/**
 * Create the production Commander CLI.
 *
 * Core operations use MajikTicket's public draft, issuer, verifier, parser,
 * serializer, and redeemer services. A host module supplies deployment-owned
 * key resolution and authenticated verification context, not duplicate
 * cryptographic or redemption implementations.
 */
export function createMajikTicketCli(options: CreateMajikTicketCliOptions = {}): Command {
  const host = options.host;
  const handlers = options.handlers ?? {};
  const io = options.io ?? DEFAULT_IO;
  const files = options.files ?? DEFAULT_FILES;
  const program = new Command()
    .name("mjktix")
    .description("MajikTicket protocol and ticket operations")
    .exitOverride();

  const emit = (status: TicketCliEnvelope["status"], operation: TicketCliOperation, data?: unknown): void => {
    io.stdout(envelope(status, operation, data === undefined ? {} : { data }));
  };

  const unavailable = (operation: TicketCliOperation, message: string): void => {
    io.stdout(envelope("unavailable", operation, {
      error: { code: MAJIK_TICKET_ERROR.OPERATION_NOT_IMPLEMENTED, message },
    }));
    io.setExitCode?.(TICKET_CLI_EXIT_CODE.NOT_IMPLEMENTED);
  };

  const fail = (operation: TicketCliOperation, error: unknown): void => {
    const details = errorDetails(error);
    const isUnavailable = error instanceof CliUnavailableError;
    const serialized = envelope(isUnavailable ? "unavailable" : "error", operation, { error: details });
    if (isUnavailable) io.stdout(serialized);
    else io.stderr(serialized);
    io.setExitCode?.(isUnavailable ? TICKET_CLI_EXIT_CODE.NOT_IMPLEMENTED : TICKET_CLI_EXIT_CODE.FAILED);
  };

  const requireHost = (): TicketCliHost => {
    if (!host) {
      throw new CliUnavailableError(
        "No CLI host provider is configured. Set MAJIK_TICKET_CLI_PROVIDER to an operator-owned local ESM module.",
      );
    }
    return host;
  };

  const readBytes = (path: string): Promise<Uint8Array> => files.readFile(path);

  const readText = async (path: string): Promise<string> => {
    try {
      return new TextDecoder("utf-8", { fatal: true }).decode(await readBytes(path));
    } catch (cause) {
      if (cause instanceof TypeError) throw cause;
      throw new TypeError(`Input file "${path}" could not be read as UTF-8.`, { cause });
    }
  };

  const readTicket = async (sdk: MajikTicket, path: string) => {
    if (extname(path).toLowerCase() === ".json") return sdk.parseJSONText(await readText(path));
    return sdk.parse(await readBytes(path));
  };

  const keyReferences = (commandOptions: Readonly<Record<string, unknown>>): TicketCliKeyReferences => {
    const authorityKeyRef = commandOptions.authorityKeyRef === undefined
      ? undefined
      : asKeyReference(commandOptions.authorityKeyRef, "--authority-key-ref");
    const issuerKeyRef = commandOptions.issuerKeyRef === undefined
      ? undefined
      : asKeyReference(commandOptions.issuerKeyRef, "--issuer-key-ref");
    const signerKeyRef = commandOptions.signerKeyRef === undefined
      ? undefined
      : asKeyReference(commandOptions.signerKeyRef, "--signer-key-ref");
    const receiptKeyRef = commandOptions.receiptKeyRef === undefined
      ? undefined
      : asKeyReference(commandOptions.receiptKeyRef, "--receipt-key-ref");
    return Object.freeze({
      ...(authorityKeyRef !== undefined ? { authorityKeyRef } : {}),
      ...(issuerKeyRef !== undefined ? { issuerKeyRef } : {}),
      ...(signerKeyRef !== undefined ? { signerKeyRef } : {}),
      ...(receiptKeyRef !== undefined ? { receiptKeyRef } : {}),
    });
  };

  const invokeExtension = async (
    operation: TicketCliOperation,
    args: readonly string[],
    commandOptions: Readonly<Record<string, unknown>>,
  ): Promise<void> => {
    try {
      // Validate every option whose name denotes a key before it reaches a
      // deployment-specific handler. Extensions receive opaque handles only.
      keyReferences(commandOptions);
      const handler = handlers[operation];
      if (!handler) {
        unavailable(
          operation,
          operation === "cosign" || operation === "finalize"
            ? "PendingTicket handles are process-local and cannot currently be resumed from a file. Persistent multi-step issuance is not implemented."
            : "This deployment-specific command is not implemented by the core CLI yet.",
        );
        return;
      }
      const result = await handler({ operation, args, options: normalizeExtensionOptions(commandOptions) });
      emit("success", operation, result);
      io.setExitCode?.(TICKET_CLI_EXIT_CODE.SUCCESS);
    } catch (error) {
      fail(operation, error);
    }
  };

  const draft = program.command("draft").description("Validate and inspect ticket draft JSON");
  draft.command("validate <input>")
    .description("Validate a draft through MajikTicket.createDraft")
    .action(async (input: string) => {
      try {
        const runtime = host;
        const sdk = runtime ? await runtime.createSdk({}) : new MajikTicket();
        const value = asRecord(parseStrictJsonText(await readText(input)));
        const result = sdk.createDraft(value as unknown as TicketDraftInput);
        emit("success", "draft.validate", {
          status: "validated",
          ticketId: result.ticketId,
          authorityId: result.authorityId,
          issuerId: result.issuerId,
          profile: result.profile,
          validity: result.validity,
        });
        io.setExitCode?.(TICKET_CLI_EXIT_CODE.SUCCESS);
      } catch (error) {
        fail("draft.validate", error);
      }
    });
  draft.command("inspect <input>")
    .description("Read draft JSON without issuing or authenticating it")
    .action(async (input: string) => {
      try {
        const runtime = host;
        const sdk = runtime ? await runtime.createSdk({}) : new MajikTicket();
        const value = asRecord(parseStrictJsonText(await readText(input)));
        const draft = sdk.createDraft(value as unknown as TicketDraftInput);
        emit("success", "draft.inspect", {
          state: "unsigned_draft",
          trustState: "not_applicable",
          draft: {
            ticketId: draft.ticketId,
            authorityId: draft.authorityId,
            issuerId: draft.issuerId,
            profile: draft.profile,
            profileData: draft.profileData,
            validity: draft.validity,
            usage: draft.usage,
            signingPolicy: draft.signingPolicy,
            holderPolicy: draft.holderPolicy,
            extensions: draft.extensions,
            metadata: draft.metadata,
            transferPolicy: draft.transferPolicy,
            authorityContext: draft.authorityContext,
            supersedes: draft.supersedes,
          },
          notice: "Draft inspection validates the draft shape but does not issue a ticket or establish authority trust.",
        });
        io.setExitCode?.(TICKET_CLI_EXIT_CODE.SUCCESS);
      } catch (error) {
        fail("draft.inspect", error);
      }
    });

  program.command("issue <draft>")
    .description("Issue a ticket; persist a pending session when staff or holder proofs remain")
    .requiredOption("--authority-key-ref <reference>", "Opaque local key-provider reference; never raw key bytes")
    .requiredOption("--issuer-key-ref <reference>", "Opaque local key-provider reference; never raw key bytes")
    .requiredOption("-o, --output <path>", "Finalized ticket output; existing files are never overwritten")
    .option("--pending-file <path>", "Private JSON checkpoint used when additional signatures are required")
    .action(async (input: string, commandOptions: Record<string, unknown>) => {
      try {
        const runtime = requireHost();
        const sdk = await runtime.createSdk(keyReferences(commandOptions));
        const value = asRecord(parseStrictJsonText(await readText(input)));
        const draftValue = sdk.createDraft(value as unknown as TicketDraftInput);
        const pending = await sdk.issuer.issue(draftValue);
        if ((pending.missingSignerIds?.length ?? 0) > 0) {
          const pendingFile = String(commandOptions.pendingFile ?? "");
          if (!pendingFile) {
            throw new CliUnavailableError(
              "This ticket requires additional staff or holder proofs. Re-run issue with --pending-file <path> so the unsealed issuance can be resumed safely.",
            );
          }
          if (pendingFile === String(commandOptions.output)) {
            throw new TypeError("--pending-file and --output must be different paths.");
          }
          const session = sdk.issuer.exportPending(pending);
          await files.writeFileExclusive(pendingFile, encodeSession(session));
          emit("success", "issue", {
            status: "pending",
            ticketId: draftValue.ticketId,
            pendingFile,
            collectedProofs: pending.collectedProofs,
            missingPurposes: pending.missingPurposes,
            missingSignerIds: pending.missingSignerIds,
          });
          io.setExitCode?.(TICKET_CLI_EXIT_CODE.SUCCESS);
          return;
        }
        const finalized = await sdk.issuer.finalize(pending);
        const bytes = await sdk.serialize(finalized);
        const output = String(commandOptions.output);
        await files.writeFileExclusive(output, bytes);
        emit("success", "issue", {
          status: "finalized",
          ticketId: finalized.ticketId,
          output,
          bytesWritten: bytes.byteLength,
        });
        io.setExitCode?.(TICKET_CLI_EXIT_CODE.SUCCESS);
      } catch (error) {
        fail("issue", error);
      }
    });

  program.command("cosign <pending>")
    .description("Restore a pending issuance, collect one authorized proof, and atomically persist the updated session")
    .requiredOption("--signer-id <id>", "Authority-authorized signer ID to collect")
    .requiredOption("--signer-key-ref <reference>", "Opaque local key-provider reference; never raw key bytes")
    .option("--authority-key-ref <reference>", "Opaque local authority-key reference for trust/signing composition")
    .option("--issuer-key-ref <reference>", "Opaque local issuer-key reference for signer resolution")
    .action(async (pendingFile: string, commandOptions: Record<string, unknown>) => {
      try {
        const runtime = requireHost();
        const sdk = await runtime.createSdk(keyReferences(commandOptions));
        const withExclusiveLock = requireSessionLock(files);
        const writeFileAtomic = requireSessionAtomicWrite(files);
        const signerId = parseSignerId(commandOptions.signerId);
        const result = await withExclusiveLock(pendingFile, async () => {
          const session = parseStrictJsonText(await readText(pendingFile));
          const pending = await sdk.issuer.restorePending(session);
          const updated = await sdk.issuer.collectSignature(pending, signerId);
          const saved = sdk.issuer.exportPending(updated);
          await writeFileAtomic(pendingFile, encodeSession(saved));
          return updated;
        });
        emit("success", "cosign", {
          status: "pending",
          pendingFile,
          signerId,
          collectedProofs: result.collectedProofs,
          missingPurposes: result.missingPurposes,
          missingSignerIds: result.missingSignerIds,
        });
        io.setExitCode?.(TICKET_CLI_EXIT_CODE.SUCCESS);
      } catch (error) {
        fail("cosign", error);
      }
    });

  program.command("finalize <pending>")
    .description("Restore a pending issuance, revalidate all proofs, and write the finalized ticket")
    .requiredOption("--authority-key-ref <reference>", "Opaque local key-provider reference; never raw key bytes")
    .requiredOption("-o, --output <path>", "New finalized ticket path; existing files are never overwritten")
    .option("--issuer-key-ref <reference>", "Opaque local issuer-key reference for signer resolution")
    .action(async (pendingFile: string, commandOptions: Record<string, unknown>) => {
      try {
        const runtime = requireHost();
        const sdk = await runtime.createSdk(keyReferences(commandOptions));
        const withExclusiveLock = requireSessionLock(files);
        const removeFile = requireSessionRemoveFile(files);
        const output = String(commandOptions.output);
        if (output === pendingFile) throw new TypeError("--output and the pending session path must be different.");
        const finalized = await withExclusiveLock(pendingFile, async () => {
          const session = parseStrictJsonText(await readText(pendingFile));
          const pending = await sdk.issuer.restorePending(session);
          if ((pending.missingSignerIds?.length ?? 0) > 0) {
            throw new MajikTicketError(
              MAJIK_TICKET_ERROR.MISSING_REQUIRED_SIGNATURE,
              "Required staff or holder proofs are still missing; collect them with cosign before finalizing.",
            );
          }
          const ticket = await sdk.issuer.finalize(pending);
          const bytes = await sdk.serialize(ticket);
          await files.writeFileExclusive(output, bytes);
          let pendingFileRemoved = false;
          try {
            await removeFile(pendingFile);
            pendingFileRemoved = true;
          } catch {
            // The finalized output is already durable. A retained unsealed
            // checkpoint is harmless and can be manually removed.
          }
          return { ticket, bytesWritten: bytes.byteLength, pendingFileRemoved };
        });
        emit("success", "finalize", {
          status: "finalized",
          ticketId: finalized.ticket.ticketId,
          output,
          bytesWritten: finalized.bytesWritten,
          pendingFileRemoved: finalized.pendingFileRemoved,
        });
        io.setExitCode?.(TICKET_CLI_EXIT_CODE.SUCCESS);
      } catch (error) {
        fail("finalize", error);
      }
    });

  program.command("inspect <ticket>")
    .description("Parse and display ticket claims; output is explicitly unverified")
    .action(async (path: string) => {
      try {
        const sdk = host ? await host.createSdk({}) : new MajikTicket();
        const document = await readTicket(sdk, path);
        emit("success", "inspect", {
          trustState: document.trustState,
          verificationStatus: "not_performed",
          ticket: sdk.serializeJSON(document),
          notice: "Inspection only parses the document. Claims, signer identities, and embedded keys remain untrusted until verify succeeds.",
        });
        io.setExitCode?.(TICKET_CLI_EXIT_CODE.SUCCESS);
      } catch (error) {
        fail("inspect", error);
      }
    });

  program.command("verify <ticket>")
    .description("Verify a ticket through MajikTicket.verifier and configured local trust")
    .action(async (path: string) => {
      try {
        const runtime = requireHost();
        const sdk = await runtime.createSdk({});
        const document = await readTicket(sdk, path);
        const context = await runtime.resolveVerificationContext(document);
        const result = await sdk.verifier.verify(document, context);
        if (result.status === "valid") {
          emit("success", "verify", { verification: result });
          io.setExitCode?.(TICKET_CLI_EXIT_CODE.SUCCESS);
        } else {
          emit("rejected", "verify", { verification: result });
          io.setExitCode?.(TICKET_CLI_EXIT_CODE.FAILED);
        }
      } catch (error) {
        fail("verify", error);
      }
    });

  program.command("redeem <ticket>")
    .description("Verify and then redeem through MajikTicket.redeemer")
    .requiredOption("--attempt-file <path>", "Persist/reuse the exact redemption attempt ID for safe retries")
    .option("--receipt-key-ref <reference>", "Opaque local receipt-signing key-provider reference")
    .action(async (path: string, commandOptions: Record<string, unknown>) => {
      try {
        const runtime = requireHost();
        const sdk = await runtime.createSdk(keyReferences(commandOptions));
        const document = await readTicket(sdk, path);
        const context = await runtime.resolveVerificationContext(document);
        const verification = await sdk.verifier.verify(document, context);
        if (verification.status !== "valid") {
          emit("rejected", "redeem", { status: "not_redeemed", verification });
          io.setExitCode?.(TICKET_CLI_EXIT_CODE.FAILED);
          return;
        }
        const redeemer = sdk.redeemer;
        if (!redeemer) {
          throw new CliUnavailableError("The configured MajikTicket instance has no durable redeemer.");
        }
        if (!runtime.verifierId) {
          throw new CliUnavailableError("The host provider must supply the authenticated verifierId for this scanner.");
        }
        const finalized = new FinalizedTicket(
          document.toData() as FinalizedTicketData,
          sdk.profiles,
        );
        const attemptFile = String(commandOptions.attemptFile);
        const selection = await loadOrCreateAttempt(files, redeemer, attemptFile);
        const result = await redeemer.redeem(
          finalized,
          verification,
          runtime.verifierId,
          selection.attempt,
        );
        if (result.status === "redeemed") {
          emit("success", "redeem", {
            redemption: result,
            attemptFile,
            attemptSource: selection.source,
          });
          io.setExitCode?.(TICKET_CLI_EXIT_CODE.SUCCESS);
        } else {
          emit("rejected", "redeem", {
            redemption: result,
            attemptFile,
            attemptSource: selection.source,
          });
          io.setExitCode?.(TICKET_CLI_EXIT_CODE.FAILED);
        }
      } catch (error) {
        fail("redeem", error);
      }
    });

  const ledger = program.command("ledger").description("Inspect and export redemption ledgers");
  ledger.command("inspect <store>")
    .description("Show a read-only summary of a local redemption ledger")
    .action(async (path: string) => {
      try {
        // Read first so an inspection never creates a new empty ledger.
        await readBytes(path);
        const store = new FileRedemptionStore({ filePath: path });
        // FileRedemptionStore validates the stored hash chain before emitting
        // this canonical JSON snapshot. Parsing this library-generated value
        // avoids imposing the ticket-JSON 4 MiB limit on a potentially larger
        // local ledger backup.
        const snapshot = asRecord(JSON.parse(
          new TextDecoder("utf-8", { fatal: true }).decode(await store.exportSnapshot()),
        ));
        if (!Array.isArray(snapshot.records)) {
          throw new TypeError("The exported redemption ledger snapshot has no records array.");
        }
        emit("success", "ledger.inspect", {
          schema: "MJKTIX-REDEMPTION-LEDGER",
          ledgerId: snapshot.ledgerId,
          revision: snapshot.revision,
          headHash: snapshot.headHash,
          receiptCount: snapshot.records.length,
          trustState: "local-integrity-checked",
          coordinationScope: "same-host-local-file",
          notice: "The hash chain and stored receipts were parsed locally. This does not prove the external backup checkpoint is current or that disconnected ledgers are globally coordinated.",
        });
        io.setExitCode?.(TICKET_CLI_EXIT_CODE.SUCCESS);
      } catch (error) {
        fail("ledger.inspect", error);
      }
    });
  ledger.command("export <store>")
    .description("Export an integrity-checked redemption-ledger snapshot")
    .requiredOption("-o, --output <path>", "New snapshot output path")
    .action(async (path: string, commandOptions: Record<string, unknown>) => {
      try {
        await readBytes(path);
        const store = new FileRedemptionStore({ filePath: path });
        const bytes = await store.exportSnapshot();
        const output = String(commandOptions.output);
        await files.writeFileExclusive(output, bytes);
        emit("success", "ledger.export", {
          output,
          bytesWritten: bytes.byteLength,
          notice: "Keep the independently retained ledger checkpoint outside this snapshot; a hash chain alone cannot detect rollback to an older valid snapshot.",
        });
        io.setExitCode?.(TICKET_CLI_EXIT_CODE.SUCCESS);
      } catch (error) {
        fail("ledger.export", error);
      }
    });

  const authority = program.command("authority").description("Inspect locally provisioned authority trust");
  const trust = authority.command("trust").description("Inspect or import authority trust material");
  trust.command("inspect <bundle>")
    .description("Inspect a trust bundle structurally without treating it as a trust anchor")
    .action(async (path: string) => {
      try {
        const bundle = parseAuthorityTrustBundle(await readBytes(path));
        emit("success", "authority.trust.inspect", {
          schema: bundle.schema,
          version: bundle.version,
          authorityId: bundle.authorityId,
          manifestRevisions: bundle.manifests.map((entry) => entry.payload.revision),
          statusUpdateRevisions: bundle.statusUpdates.map((entry) => entry.payload.revision),
          contextUpdateRevisions: bundle.contextUpdates.map((entry) => ({
            profile: entry.payload.profile,
            revision: entry.payload.revision,
          })),
          trustState: "unverified",
          notice: "Structural parsing is not trust verification. Provision an authority root and monotonic checkpoint independently, then use AuthorityTrustService to authenticate the manifest, status, and context chains.",
        });
        io.setExitCode?.(TICKET_CLI_EXIT_CODE.SUCCESS);
      } catch (error) {
        fail("authority.trust.inspect", error);
      }
    });
  trust.command("import <bundle>")
    .description("Import authority trust using a deployment-owned root and checkpoint policy")
    .action((path: string, commandOptions: Record<string, unknown>) =>
      invokeExtension("authority.trust.import", [path], commandOptions),
    );

  program.configureOutput({
    writeOut: (line) => io.stdout(line.trimEnd()),
    writeErr: () => undefined,
  });

  return program;
}

/** Convert Commander usage errors to the stable JSON/exit-code contract. */
export function reportTicketCliError(error: unknown, io: TicketCliIO = DEFAULT_IO): void {
  if (error instanceof CommanderError) {
    if (error.exitCode === 0) {
      // Explicit --help output has already been written by Commander.
      io.setExitCode?.(TICKET_CLI_EXIT_CODE.SUCCESS);
      return;
    }
    io.stderr(envelope("error", "usage", {
      error: { code: error.code, message: error.message },
    }));
    io.setExitCode?.(TICKET_CLI_EXIT_CODE.USAGE);
    return;
  }
  io.stderr(envelope("error", "usage", { error: errorDetails(error) }));
  io.setExitCode?.(TICKET_CLI_EXIT_CODE.FAILED);
}
