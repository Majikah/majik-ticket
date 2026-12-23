import { readFile, stat } from "node:fs/promises";
import { dirname, relative, resolve, isAbsolute } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";

const root = resolve(dirname(fileURLToPath(import.meta.url)), "..");
const packageJson = JSON.parse(await readFile(resolve(root, "package.json"), "utf8"));

function parseVersion(value) {
  const match = /^(\d+)\.(\d+)\.(\d+)/.exec(value);
  if (!match) throw new Error(`Unsupported Node.js version string: ${value}`);
  return match.slice(1).map(Number);
}

function compareVersions(left, right) {
  for (let index = 0; index < 3; index += 1) {
    if (left[index] !== right[index]) return left[index] - right[index];
  }
  return 0;
}

if (packageJson.name !== "@majikah/majik-ticket") {
  throw new Error("The public package name must be @majikah/majik-ticket.");
}
if (typeof packageJson.description !== "string" || packageJson.description.length === 0 || packageJson.description.length > 250) {
  throw new Error("package.json must include a concise npm description of at most 250 characters.");
}
if (packageJson.publishConfig?.access !== "public") {
  throw new Error("The scoped package must declare publishConfig.access=public for its first public release.");
}
for (const requiredFile of ["README.md", "LICENSE", "MAJIK_EVENT_README.md", "CHANGELOG.md", "RELEASE_CHECKLIST.md"]) {
  if (!packageJson.files?.includes(requiredFile)) {
    throw new Error(`The npm package allow-list must include ${requiredFile}.`);
  }
  await stat(resolve(root, requiredFile));
}

const engine = packageJson.engines?.node;
const minimumMatch = typeof engine === "string" && /^>=(\d+\.\d+\.\d+)$/.exec(engine);
if (!minimumMatch) throw new Error("package.json must declare an exact >=x.y.z Node.js engine floor.");
const minimumNode = parseVersion(minimumMatch[1]);
const actualNode = parseVersion(process.versions.node);
if (compareVersions(actualNode, minimumNode) < 0) {
  throw new Error(`Node.js ${process.versions.node} is below the declared runtime floor ${engine}.`);
}

if (!Array.isArray(packageJson.files) || !packageJson.files.includes("dist")) {
  throw new Error("The package allow-list must include dist/.");
}

const expectedExports = [".", "./cli", "./cbor", "./node", "./utils"];
const expectedUtilsTargets = {
  types: "./dist/core/utils/index.d.ts",
  import: "./dist/core/utils/index.js",
  default: "./dist/core/utils/index.js",
};
for (const [kind, target] of Object.entries(expectedUtilsTargets)) {
  if (packageJson.exports?.["./utils"]?.[kind] !== target) {
    throw new Error(`Export ./utils ${kind} must target ${target}.`);
  }
}
for (const subpath of expectedExports) {
  const entry = packageJson.exports?.[subpath];
  if (!entry || typeof entry !== "object" || !entry.types || !entry.import || !entry.default) {
    throw new Error(`Missing types/import/default export targets for ${subpath}.`);
  }
}

const distRoot = resolve(root, "dist");
const importedTargets = new Set();
for (const [subpath, entry] of Object.entries(packageJson.exports)) {
  for (const [kind, target] of Object.entries(entry)) {
    if (typeof target !== "string" || !target.startsWith("./dist/")) {
      throw new Error(`Export ${subpath} ${kind} must point inside dist/.`);
    }
    const absolute = resolve(root, target);
    const relativeTarget = relative(distRoot, absolute);
    if (relativeTarget.startsWith("..") || isAbsolute(relativeTarget)) {
      throw new Error(`Export ${subpath} ${kind} escapes dist/.`);
    }
    await stat(absolute);
    if (kind === "import" || kind === "default") importedTargets.add(absolute);
  }
}

for (const target of importedTargets) await import(pathToFileURL(target).href);

for (const subpath of expectedExports) {
  const specifier = subpath === "." ? packageJson.name : `${packageJson.name}${subpath.slice(1)}`;
  await import(specifier);
}

if (!packageJson.bin?.mjktix || !packageJson.bin?.["majik-ticket"]) {
  throw new Error("Both mjktix and majik-ticket executable names must be registered.");
}
if (packageJson.bin.mjktix !== packageJson.bin["majik-ticket"]) {
  throw new Error("The majik-ticket alias must point to the same CLI entry point as mjktix.");
}
const binPath = resolve(root, packageJson.bin.mjktix);
await stat(binPath);
const binText = await readFile(binPath, "utf8");
if (!binText.startsWith("#!/usr/bin/env node")) {
  throw new Error("The published CLI entry point must retain its Node.js shebang.");
}

console.log(JSON.stringify({
  status: "passed",
  package: packageJson.name,
  version: packageJson.version,
  node: process.versions.node,
  engine,
  exports: expectedExports,
  executables: Object.keys(packageJson.bin),
}, null, 2));
