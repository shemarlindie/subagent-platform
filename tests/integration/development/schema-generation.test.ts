import assert from "node:assert/strict";
import { execFile } from "node:child_process";
import { mkdir, readFile, stat, symlink, writeFile } from "node:fs/promises";
import { join, resolve } from "node:path";
import { pathToFileURL } from "node:url";
import { promisify } from "node:util";

import { test, type TestContext } from "vitest";

import { testDirectory } from "../../support/helpers.ts";
import { directoryLink } from "../../support/links.ts";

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

test("keeps private dependencies internal and exports recursive roots and imported helpers", async (t) => {
  const { root, input, output, generate } = await fixture(t);

  await symlink(
    resolve("node_modules"),
    join(root, "node_modules"),
    directoryLink,
  );

  await writeFile(
    input,
    `export interface Option { label: string }
interface Inner { choice: Option }
export interface Message { inner: Inner; next?: Message }`,
  );

  const other = join(root, "src/other-contract.ts");

  await writeFile(
    other,
    `import type { Option } from "./nested/message-contract.ts";
export interface Other { value: Option }`,
  );

  await generate();

  const validators = await import(pathToFileURL(output).href);
  assert.equal(validators.optionSchema.safeParse({}).success, false);
  const message = { inner: { choice: { label: "a" } } };
  assert.deepEqual(validators.messageSchema.parse(message), message);

  assert.match(
    await readFile(join(root, "src/other-contract.generated.ts"), "utf8"),
    /import \{ optionSchema \} from "\.\/nested\/message-contract\.generated\.ts"/,
  );

  await generate(true);

  // A stale generated import must not keep Option public.
  await writeFile(other, "export interface Other { value: number }");
  await generate();
  const source = await readFile(output, "utf8");

  assert.deepEqual(source.match(/export const \w+/g), [
    "export const messageSchema",
  ]);

  await writeFile(
    join(root, "src/consumer.ts"),
    'import { optionSchema as choice } from "./nested/message-contract.generated.ts";',
  );

  await generate();
  assert.match(await readFile(output, "utf8"), /export const optionSchema/);
});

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
