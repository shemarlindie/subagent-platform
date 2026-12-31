import assert from "node:assert/strict";
import { execFile } from "node:child_process";
import { mkdir, readFile, stat, writeFile } from "node:fs/promises";
import { join, resolve } from "node:path";
import { pathToFileURL } from "node:url";
import { promisify } from "node:util";

import { test, type TestContext } from "vitest";

import { testDirectory } from "../../support/helpers.ts";

const script = resolve("scripts/generate-schemas.mjs");
const { generateSchemas } = await import(pathToFileURL(script).href);

async function fixture(t: TestContext) {
  const root = await testDirectory(t, "schema-generation-");
  const folder = join(root, "src/nested");
  await mkdir(folder, { recursive: true });

  return {
    root,
    input: join(folder, "message-contract.ts"),
    output: join(folder, "message-contract.generated.ts"),
    generate: (check = false) => generateSchemas({ root, check }),
  };
}

test("rejects unmapped imports without replacing a working validator", async (t) => {
  const { input, output, generate } = await fixture(t);
  await writeFile(input, "export interface Message { text: string }");
  await generate();
  const before = await readFile(output, "utf8");

  await writeFile(
    input,
    `import type { Unmapped } from "./unmapped.ts";
export interface Message { value: Unmapped }`,
  );

  await assert.rejects(generate(), /Permissive validator.*message-contract.ts/);
  assert.equal(await readFile(output, "utf8"), before);
});

test("check mode reports missing and stale schemas without writing", async (t) => {
  const { root, input, output, generate } = await fixture(t);
  await assert.rejects(generate(true), /No schema contracts found under src/);
  await writeFile(input, "export interface Message { text: string }");
  const testFile = input.replace(".ts", ".test.ts");
  await writeFile(testFile, "export interface TestOnly { value: number }");

  await assert.rejects(
    generate(true),
    /Missing schema:.*message-contract\.generated\.ts/,
  );

  await assert.rejects(stat(output), { code: "ENOENT" });

  await generate();

  await assert.rejects(stat(testFile.replace(".ts", ".generated.ts")), {
    code: "ENOENT",
  });

  const modified = async () => (await stat(output, { bigint: true })).mtimeNs;
  const before = await modified();
  await generate(true);
  assert.equal(await modified(), before);

  await writeFile(output, "// stale");

  await assert.rejects(
    promisify(execFile)(process.execPath, [script, "--check"], { cwd: root }),
    /Stale schema:.*Run npm run schemas:generate/,
  );

  assert.equal(await readFile(output, "utf8"), "// stale");
});
