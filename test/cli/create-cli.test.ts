import { describe, expect, it, vi } from "vitest";
import type { MajikTicket } from "../../src/majik-ticket.js";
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

  it("does not claim persistent multi-step signing while PendingTicket remains process-local", async () => {
    const output: string[] = [];
    const exitCodes: number[] = [];
    const program = createMajikTicketCli({
      io: { stdout: (line) => output.push(line), stderr: () => undefined, setExitCode: (code) => exitCodes.push(code) },
    });
    await program.parseAsync([
      "cosign",
      "pending.json",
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
});
