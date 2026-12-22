import { describe, expect, it } from "vitest";
import { createMajikTicketCli } from "../../src/cli/create-cli.js";

describe("Commander CLI contract shell", () => {
  it("reports unimplemented operations without returning a success result", async () => {
    const output: string[] = [];
    const exitCodes: number[] = [];
    const program = createMajikTicketCli({
      io: { stdout: (line) => output.push(line), stderr: () => undefined, setExitCode: (code) => exitCodes.push(code) },
    });
    await program.parseAsync(["verify", "ticket.mjktix"], { from: "user" });
    expect(JSON.parse(output[0]).status).toBe("not_implemented");
    expect(exitCodes).toContain(3);
  });

  it("delegates a registered operation to its injected handler", async () => {
    const output: string[] = [];
    const program = createMajikTicketCli({
      handlers: { inspect: ({ args }) => ({ inspected: args[0] }) },
      io: { stdout: (line) => output.push(line), stderr: () => undefined },
    });
    await program.parseAsync(["inspect", "ticket.mjktix"], { from: "user" });
    expect(JSON.parse(output[0])).toMatchObject({
      status: "completed",
      operation: "inspect",
      result: { inspected: "ticket.mjktix" },
    });
  });
});
