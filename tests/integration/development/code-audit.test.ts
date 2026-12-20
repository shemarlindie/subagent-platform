import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

import { expect, test } from "vitest";

const { symbols } = await import(
  new URL("../../../scripts/audit/symbols.mjs", import.meta.url).href
);

test("losing a source caller exposes test-only use without treating callbacks as direct calls", (t) => {
  const root = mkdtempSync(join(tmpdir(), "code-audit-"));
  t.onTestFinished(() => rmSync(root, { recursive: true, force: true }));
  mkdirSync(join(root, "src"));
  const files = new Set(["src/api.ts", "src/use.ts", "src/api.test.ts"]);

  writeFileSync(
    join(root, "src/api.ts"),
    `
export function helper(flag = false) { return flag }
export function callback(flag = false) { return flag }
export function format(prefix = "") { return prefix }
export interface State { count: number }
`,
  );

  writeFileSync(
    join(root, "src/api.test.ts"),
    'import { helper } from "./api.ts"; helper(true);',
  );

  const caller = join(root, "src/use.ts");

  const uses = `
import { helper, callback, format, type State } from "./api.ts";
declare const state: State;
state.count = 1;
[true].map(callback);
console.log(callback(), format());
`;

  writeFileSync(caller, uses + "console.log(helper(true), state.count);");

  const scan = () =>
    symbols({ root, files }).map(
      ({ name, issue }: { name: string; issue: string }) => [name, issue],
    );

  expect(scan()).toEqual([
    ["helper", "flag always true"],
    ["format", "prefix omitted"],
  ]);

  writeFileSync(caller, uses);

  expect(scan()).toEqual([
    ["helper", "test use only"],
    ["format", "prefix omitted"],
    ["State.count", "no member read"],
  ]);
});
