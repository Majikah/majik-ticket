import { describe, expect, it, vi } from "vitest";
import { mkdtemp, readFile, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { FileRedemptionStore } from "../../src/adapters/file-redemption-store.js";
import type { MajikTicket } from "../../src/core/majik-ticket.js";
import type { TicketCliHost } from "../../src/cli/types.js";
import { createMajikTicketCli, parseTicketCliKeyReference, reportTicketCliError } from "../../src/cli/create-cli.js";

function makeHarness(verificationResult: unknown = {
  status: "valid",
  eligible: true,
  ticketId: "123e4567-e89b-42d3-a456-426614174000",
  verifiedAt: "2026-12-23T00:00:00.000Z",
}) {
  const output: string[] = [];
  const errors: string[] = [];
  const exitCodes: number[] = [];
  const document = {
    trustState: "unverified",
    ticketId: "123e4567-e89b-42d3-a456-426614174000",
    toData: () => ({ proofs: {} }),
  };
  const sdk = {
    parse: vi.fn(async () => document),
    parseJSONText: vi.fn(() => document),
    serializeJSON: vi.fn(() => ({ ticketId: document.ticketId, claim: "untrusted" })),
    verifier: { verify: vi.fn(async () => verificationResult) },
    redeemer: { redeem: vi.fn(), createAttempt: vi.fn() },
    profiles: {},
    createDraft: vi.fn((value: unknown) => value),
    issuer: {
      issue: vi.fn(async () => ({ status: "pending" })),
      finalize: vi.fn(async () => ({ ticketId: document.ticketId })),
    },
    serialize: vi.fn(async () => new Uint8Array([1, 2, 3])),
  } as unknown as MajikTicket;
  const host: TicketCliHost = {
    createSdk: vi.fn(() => sdk),
    resolveVerificationContext: vi.fn(() => ({ profileContext: { eventId: "trusted-local-event" } })),
    verifierId: "scanner-installation-01" as never,
  };
  const files = {
    readFile: vi.fn(async () => new TextEncoder().encode('{"draft":true}')),
    writeFileExclusive: vi.fn(async () => undefined),
  };
  const program = createMajikTicketCli({
    host,
    files,
    io: {
      stdout: (line) => output.push(line),
      stderr: (line) => errors.push(line),
      setExitCode: (code) => exitCodes.push(code),
    },
  });
  return { program, host, sdk, files, output, errors, exitCodes, document };
}

describe("MajikTicket CLI service integration", () => {
  it("inspects parsed claims while explicitly retaining unverified status", async () => {
    const h = makeHarness();
    await h.program.parseAsync(["inspect", "ticket.mjktix"], { from: "user" });
    const result = JSON.parse(h.output[0]!);
    expect(result).toMatchObject({
      schema: "MJKTIX-CLI-RESULT",
      status: "success",
      operation: "inspect",
      data: {
        trustState: "unverified",
        verificationStatus: "not_performed",
      },
    });
    expect(h.sdk.verifier.verify).not.toHaveBeenCalled();
  });

  it("delegates verify to the configured MajikTicket verifier and trusted host context", async () => {
    const h = makeHarness();
    await h.program.parseAsync(["verify", "ticket.mjktix"], { from: "user" });
    expect(h.host.resolveVerificationContext).toHaveBeenCalledWith(h.document);
    expect(h.sdk.verifier.verify).toHaveBeenCalledWith(
      h.document,
      { profileContext: { eventId: "trusted-local-event" } },
    );
    expect(JSON.parse(h.output[0]!).status).toBe("success");
    expect(h.exitCodes.at(-1)).toBe(0);
  });

  it("does not attempt redemption when verification is not valid", async () => {
    const h = makeHarness({
      status: "indeterminate",
      eligible: false,
      ticketId: "123e4567-e89b-42d3-a456-426614174000",
      verifiedAt: "2026-12-23T00:00:00.000Z",
      reasonCode: "PROFILE_CONTEXT_UNAVAILABLE",
      message: "Expected event identity is missing.",
      contextFreshness: "missing",
    });
    await h.program.parseAsync([
      "redeem",
      "ticket.mjktix",
      "--attempt-file",
      "attempt-001.json",
    ], { from: "user" });
    const result = JSON.parse(h.output[0]!);
    expect(result).toMatchObject({
      status: "rejected",
      operation: "redeem",
      data: { status: "not_redeemed", verification: { status: "indeterminate" } },
    });
    expect(h.sdk.redeemer?.redeem).not.toHaveBeenCalled();
    expect(h.files.readFile).toHaveBeenCalledTimes(1);
    expect(h.exitCodes.at(-1)).toBe(1);
  });

  it("passes only validated opaque key references to the host provider and writes finalized bytes exclusively", async () => {
    const h = makeHarness();
    await h.program.parseAsync([
      "issue",
      "draft.json",
      "--authority-key-ref",
      "keychain:organizer-authority",
      "--issuer-key-ref",
      "keychain:box-office-issuer",
      "--output",
      "issued.mjktix",
    ], { from: "user" });

    expect(h.host.createSdk).toHaveBeenCalledWith({
      authorityKeyRef: "keychain:organizer-authority",
      issuerKeyRef: "keychain:box-office-issuer",
    });
    expect(h.files.writeFileExclusive).toHaveBeenCalledWith(
      "issued.mjktix",
      new Uint8Array([1, 2, 3]),
    );
    expect(JSON.parse(h.output[0]!)).toMatchObject({
      status: "success",
      operation: "issue",
      data: { status: "finalized" },
    });
  });

  it("rejects key bytes and secret-like values as command-line key references", () => {
    expect(parseTicketCliKeyReference("keychain:organizer-key")).toBe("keychain:organizer-key");
    expect(() => parseTicketCliKeyReference("-----BEGIN PRIVATE KEY-----")).toThrow();
    expect(() => parseTicketCliKeyReference("abCDef0123456789+/==")).toThrow();
    expect(() => parseTicketCliKeyReference("my passphrase")).toThrow();
  });

  it("returns a stable unavailable result when no host provider is configured", async () => {
    const output: string[] = [];
    const exitCodes: number[] = [];
    const program = createMajikTicketCli({
      io: { stdout: (line) => output.push(line), stderr: () => undefined, setExitCode: (code) => exitCodes.push(code) },
      files: {
        readFile: async () => new Uint8Array([1]),
        writeFileExclusive: async () => undefined,
      },
    });
    await program.parseAsync(["verify", "ticket.mjktix"], { from: "user" });
    expect(JSON.parse(output[0]!)).toMatchObject({
      schema: "MJKTIX-CLI-RESULT",
      status: "unavailable",
      operation: "verify",
    });
    expect(exitCodes.at(-1)).toBe(3);
  });

  it("returns unavailable when no host provider is configured for persistent co-signing", async () => {
    const output: string[] = [];
    const exitCodes: number[] = [];
    const program = createMajikTicketCli({
      io: { stdout: (line) => output.push(line), stderr: () => undefined, setExitCode: (code) => exitCodes.push(code) },
    });
    await program.parseAsync([
      "cosign",
      "pending.json",
      "--signer-id",
      "cosign-staff-01",
      "--signer-key-ref",
      "keychain:staff-signing-key",
    ], { from: "user" });
    expect(JSON.parse(output[0]!)).toMatchObject({
      status: "unavailable",
      operation: "cosign",
    });
    expect(exitCodes.at(-1)).toBe(3);
  });

  it("serializes unexpected CLI errors inside the versioned error envelope", () => {
    const stderr: string[] = [];
    const exitCodes: number[] = [];
    reportTicketCliError(new Error("Unexpected command failure"), {
      stdout: () => undefined,
      stderr: (line) => stderr.push(line),
      setExitCode: (code) => exitCodes.push(code),
    });
    expect(JSON.parse(stderr[0]!)).toMatchObject({
      schema: "MJKTIX-CLI-RESULT",
      status: "error",
      operation: "usage",
      error: {
        code: "CLI_OPERATION_FAILED",
        message: "Unexpected command failure",
      },
    });
    expect(exitCodes.at(-1)).toBe(1);
  });

  it("persists a pending session when issue requires additional proofs", async () => {
    const h = makeHarness();
    const draft = { ticketId: "123e4567-e89b-42d3-a456-426614174000" };
    const pending = {
      status: "pending",
      collectedProofs: [],
      missingPurposes: ["staff-cosign"],
      missingSignerIds: ["cosign-staff-01"],
    };
    const session = { schema: "MJKTIX-ISSUANCE-SESSION", version: 1, signerProofs: [] };
    vi.mocked(h.sdk.createDraft).mockReturnValue(draft as never);
    vi.mocked(h.sdk.issuer.issue).mockResolvedValue(pending as never);
    h.sdk.issuer.exportPending = vi.fn(() => session as never);

    await h.program.parseAsync([
      "issue",
      "draft.json",
      "--authority-key-ref",
      "keychain:authority",
      "--issuer-key-ref",
      "keychain:issuer",
      "--output",
      "ticket.mjktix",
      "--pending-file",
      "ticket.pending.json",
    ], { from: "user" });

    expect(h.sdk.issuer.finalize).not.toHaveBeenCalled();
    expect(h.files.writeFileExclusive).toHaveBeenCalledWith(
      "ticket.pending.json",
      expect.any(Uint8Array),
    );
    expect(JSON.parse(h.output[0]!)).toMatchObject({
      status: "success",
      operation: "issue",
      data: {
        status: "pending",
        pendingFile: "ticket.pending.json",
        missingSignerIds: ["cosign-staff-01"],
      },
    });
  });

  it("restores, co-signs, and atomically replaces a pending issuance session", async () => {
    const h = makeHarness();
    const initial = { schema: "MJKTIX-ISSUANCE-SESSION", version: 1 };
    const saved = { schema: "MJKTIX-ISSUANCE-SESSION", version: 1, signerProofs: ["staff"] };
    const updated = {
      status: "pending",
      collectedProofs: [{ signerId: "cosign-staff-01" }],
      missingPurposes: [],
      missingSignerIds: [],
    };
    h.files.readFile.mockResolvedValue(new TextEncoder().encode(JSON.stringify(initial)));
    h.sdk.issuer.restorePending = vi.fn(async () => ({ status: "pending" }) as never);
    h.sdk.issuer.collectSignature = vi.fn(async () => updated as never);
    h.sdk.issuer.exportPending = vi.fn(() => saved as never);
    const atomicWrite = vi.fn(async () => undefined);
    const exclusiveLock = vi.fn(async (_path: string, operation: () => Promise<unknown>) => operation());
    Object.assign(h.files, {
      writeFileAtomic: atomicWrite,
      withExclusiveLock: exclusiveLock,
      removeFile: vi.fn(async () => undefined),
    });

    await h.program.parseAsync([
      "cosign",
      "ticket.pending.json",
      "--signer-id",
      "cosign-staff-01",
      "--signer-key-ref",
      "keychain:staff-key",
    ], { from: "user" });

    expect(h.host.createSdk).toHaveBeenCalledWith({ signerKeyRef: "keychain:staff-key" });
    expect(h.sdk.issuer.restorePending).toHaveBeenCalledWith(initial);
    expect(h.sdk.issuer.collectSignature).toHaveBeenCalledWith(
      { status: "pending" },
      "cosign-staff-01",
    );
    expect(exclusiveLock).toHaveBeenCalledOnce();
    expect(atomicWrite).toHaveBeenCalledWith(
      "ticket.pending.json",
      expect.any(Uint8Array),
    );
    expect(JSON.parse(h.output[0]!)).toMatchObject({
      status: "success",
      operation: "cosign",
      data: { status: "pending", missingSignerIds: [] },
    });
  });

  it("finalizes only after restoring and revalidating a complete session, then removes the pending file", async () => {
    const h = makeHarness();
    const session = { schema: "MJKTIX-ISSUANCE-SESSION", version: 1 };
    const pending = { status: "pending", missingSignerIds: [] };
    const ticket = { ticketId: "123e4567-e89b-42d3-a456-426614174000" };
    h.files.readFile.mockResolvedValue(new TextEncoder().encode(JSON.stringify(session)));
    h.sdk.issuer.restorePending = vi.fn(async () => pending as never);
    h.sdk.issuer.finalize = vi.fn(async () => ticket as never);
    const removeFile = vi.fn(async () => undefined);
    const exclusiveLock = vi.fn(async (_path: string, operation: () => Promise<unknown>) => operation());
    Object.assign(h.files, {
      withExclusiveLock: exclusiveLock,
      removeFile,
    });

    await h.program.parseAsync([
      "finalize",
      "ticket.pending.json",
      "--authority-key-ref",
      "keychain:authority",
      "--output",
      "ticket.mjktix",
    ], { from: "user" });

    expect(h.sdk.issuer.restorePending).toHaveBeenCalledWith(session);
    expect(h.sdk.issuer.finalize).toHaveBeenCalledWith(pending);
    expect(h.files.writeFileExclusive).toHaveBeenCalledWith(
      "ticket.mjktix",
      new Uint8Array([1, 2, 3]),
    );
    expect(removeFile).toHaveBeenCalledWith("ticket.pending.json");
    expect(JSON.parse(h.output[0]!)).toMatchObject({
      status: "success",
      operation: "finalize",
      data: { status: "finalized", pendingFileRemoved: true },
    });
  });


  it("inspects and exports a real integrity-checked local redemption ledger", async () => {
    const directory = await mkdtemp(join(tmpdir(), "majik-ticket-cli-ledger-"));
    try {
      const ledgerPath = join(directory, "redemptions.ledger");
      const snapshotPath = join(directory, "redemptions.snapshot.json");
      const store = new FileRedemptionStore({ filePath: ledgerPath });
      const checkpoint = await store.getCheckpoint();

      const output: string[] = [];
      const inspect = createMajikTicketCli({
        io: {
          stdout: (line) => output.push(line),
          stderr: (line) => output.push(line),
        },
      });
      await inspect.parseAsync(["ledger", "inspect", ledgerPath], { from: "user" });

      expect(JSON.parse(output[0]!)).toMatchObject({
        status: "success",
        operation: "ledger.inspect",
        data: {
          ledgerId: checkpoint.ledgerId,
          revision: 0,
          headHash: checkpoint.headHash,
          receiptCount: 0,
          trustState: "local-integrity-checked",
          coordinationScope: "same-host-local-file",
        },
      });

      const exported: string[] = [];
      const exportProgram = createMajikTicketCli({
        io: {
          stdout: (line) => exported.push(line),
          stderr: (line) => exported.push(line),
        },
      });
      await exportProgram.parseAsync([
        "ledger",
        "export",
        ledgerPath,
        "--output",
        snapshotPath,
      ], { from: "user" });

      const result = JSON.parse(exported[0]!);
      expect(result).toMatchObject({
        status: "success",
        operation: "ledger.export",
        data: { output: snapshotPath },
      });
      const snapshot = JSON.parse(await readFile(snapshotPath, "utf8"));
      expect(snapshot).toMatchObject({
        schema: "MJKTIX-REDEMPTION-LEDGER",
        ledgerId: checkpoint.ledgerId,
        revision: 0,
        headHash: checkpoint.headHash,
        records: [],
      });
    } finally {
      await rm(directory, { recursive: true, force: true });
    }
  });

});
