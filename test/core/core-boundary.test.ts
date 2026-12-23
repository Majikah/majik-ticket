import { describe, expect, it } from "vitest";
import { readdir, readFile } from "node:fs/promises";
import { dirname, relative, resolve, sep } from "node:path";
import { fileURLToPath } from "node:url";

const coreRoot = resolve(fileURLToPath(new URL("../../src/core", import.meta.url)));

async function listTypeScriptFiles(directory: string): Promise<string[]> {
  const entries = await readdir(directory, { withFileTypes: true });
  const nested = await Promise.all(entries.map(async (entry) => {
    const fullPath = resolve(directory, entry.name);
    if (entry.isDirectory()) return listTypeScriptFiles(fullPath);
    return entry.isFile() && entry.name.endsWith(".ts") ? [fullPath] : [];
  }));
  return nested.flat();
}

describe("portable core dependency boundary", () => {
  it("does not import modules outside src/core", async () => {
    const files = await listTypeScriptFiles(coreRoot);
    const importPattern = /(?:\bfrom\s*|\bimport\s*\()\s*["'](\.{1,2}\/[^"']+)["']/g;
    const violations: string[] = [];

    for (const file of files) {
      const source = await readFile(file, "utf8");
      for (const match of source.matchAll(importPattern)) {
        const specifier = match[1];
        if (!specifier) continue;
        const target = resolve(dirname(file), specifier);
        const relativeTarget = relative(coreRoot, target);
        if (relativeTarget === ".." || relativeTarget.startsWith(".." + sep)) {
          violations.push(relative(coreRoot, file) + " -> " + specifier);
        }
      }
    }

    expect(violations, violations.join("\n")).toEqual([]);
  });
});
