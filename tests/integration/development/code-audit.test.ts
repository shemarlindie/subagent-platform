import { mkdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";

import { expect, test } from "vitest";

import { testDirectory } from "../../support/helpers.ts";

const audit = new URL("../../../scripts/audit/", import.meta.url).href;
const { changedLines, classify } = await import(audit + "checkout.mjs");
const { duplicates } = await import(audit + "duplicates.mjs");
const { comparison } = await import(audit + "summary.mjs");
const { symbols } = await import(audit + "symbols.mjs");

test("distinguishes lost callers from callbacks and test-only use", async (t) => {
  const root = await testDirectory(t, "code-audit-");
  mkdirSync(join(root, "src"));
  const files = new Set(["src/api.ts", "src/use.ts", "src/api.test.ts"]);

  writeFileSync(
    join(root, "src/api.ts"),
    `
export function helper(flag = false, prefix = "") { return prefix + flag }
export function callback(flag = false) { return flag }
export interface State { count: number }
`,
  );

  writeFileSync(
    join(root, "src/api.test.ts"),
    'import { helper } from "./api.ts"; helper(true);',
  );

  const caller = join(root, "src/use.ts");

  const uses = `
import { helper, callback, type State } from "./api.ts";
declare const state: State;
state["count"] = 1;
[true].map(callback);
console.log(callback());
`;

  writeFileSync(caller, uses + "console.log(helper(true), state.count);");

  const scan = () => symbols({ root, files });

  expect(scan()).toMatchObject([
    { name: "helper", issue: "flag always true" },
    { name: "helper", issue: "prefix omitted" },
  ]);

  writeFileSync(caller, uses);

  expect(scan()).toMatchObject([
    { name: "helper", issue: "test use only" },
    { name: "State.count", issue: "no member read" },
  ]);
});

test("combines direct and interface calls when checking explicit options", async (t) => {
  const root = await testDirectory(t, "options-");
  const file = "options.ts";

  writeFileSync(
    join(root, file),
    `type Options = { title?: string; refresh?: boolean };
interface View { render(view?: Options): void; unused(): void }
class Panel implements View {
  render(this: Panel, view?: Readonly<Options>) { console.log(view?.title, view?.refresh) }
  unused() {}
}
const panel = new Panel();
const view: View = panel;
panel.render();
view.render({ refresh: true });
function patch(update: Partial<Options> & { force?: boolean }) { console.log(update.force) }
patch({});`,
  );

  expect(symbols({ root, files: new Set([file]) })).toMatchObject([
    { name: "View.unused", issue: "no member read" },
    { name: "Panel.render", issue: "view.title omitted" },
    { name: "Panel.unused", issue: "no member read" },
    { name: "patch", issue: "update.force omitted" },
  ]);
});

test("counts copied and typed members without hiding overwritten or unread keys", async (t) => {
  const root = await testDirectory(t, "reads-");
  const file = "reads.tsx";

  writeFileSync(
    join(root, file),
    `type Row = { id: string; stale: boolean } | { title: string };
declare const row: Row;
const copy = { ...row, stale: true };
declare const drag: Extract<{ onDrag(): void }, { onDrag(): void }>;
const view = <div {...drag} />;
let cached: { forget(): void } | undefined;
const attempt = { forget() {}, unused() {} };
cached = attempt;
cached.forget();`,
  );

  expect(symbols({ root, files: new Set([file]) })).toMatchObject([
    { name: "Row.stale", issue: "no member read" },
    { name: "attempt.unused", issue: "no member read" },
  ]);
});

test("matches unread members by owner and consumes each union occurrence once", async (t) => {
  const root = await testDirectory(t, "unread-");
  const file = "rows.ts";
  const files = new Set([file]);

  function scan(source: string) {
    writeFileSync(join(root, file), source);

    return symbols({ root, files });
  }

  const prior = scan(`type ChildRow = { timestamp: number };
type Row = { kind: "text" };`);

  const current = scan(`type OtherRow = { timestamp: number };
type Row = { kind: "image" }
  | { kind: "text" };`);

  const findings = classify(
    current,
    prior,
    (_file: string, line: number) => line < 3,
  );

  expect(findings).toMatchObject([
    { name: "OtherRow.timestamp", status: "new" },
    { name: "Row.kind", status: "new" },
    { name: "Row.kind", status: "existing" },
  ]);
});

test("keeps new and touched pairs and filters unchanged copies", async (t) => {
  const temp = await testDirectory(t, "duplicates-");

  const imports =
    'import { one, two, three, four, five, six, seven, eight, nine, ten } from "lib";\nimport {\n  extra,\n} from "another";\n';

  const body =
    'const data = await import("./data.ts");\nconsole.log(data.first, data.second, data.third);\n';

  const setup =
    'const dir = mkdtempSync(join(tmpdir(), "one"));\nonTestFinished(() => rmSync(dir, { recursive: true, force: true }));\n';

  const label = "const label = data.label.trim();\n";
  const count = "const count = data.count ?? 0;\n";

  function tree(name: string, edit: boolean) {
    const root = join(temp, name);
    mkdirSync(root);

    const files = {
      "a.ts": imports + body,
      "b.tsx": imports + (edit ? body : ""),
      "c.ts": label + count,
      "d.ts": label + (edit ? "" : "notify();\n") + count,
      // This pair stays unchanged and should only count toward the totals.
      "e.ts": setup,
      "f.ts": setup,
      "first.test.ts": setup,
      "second-test-harness.ts": edit ? "  " + setup + "use(dir);\n" : setup,
    };

    for (const [path, text] of Object.entries(files)) {
      writeFileSync(join(root, path), text);
    }

    return { root, files: new Set(Object.keys(files)) };
  }

  const previous = tree("before", false);
  const current = tree("after", true);

  const { implementation, tests } = duplicates(
    { previous, current },
    temp,
    20,
    changedLines(previous, current),
  );

  expect(implementation.pairs).toHaveLength(2);

  for (const spans of [
    [
      { file: "a.ts", start: 5, end: 6, changed: false },
      { file: "b.tsx", start: 5, end: 6, changed: true },
    ],
    // Removing notify() joins two existing lines without adding either.
    [
      { file: "c.ts", start: 1, end: 2, changed: false },
      { file: "d.ts", start: 1, end: 2, changed: false },
    ],
  ]) {
    expect(implementation.pairs).toContainEqual(
      expect.objectContaining({
        status: "new",
        spans: expect.arrayContaining(spans),
      }),
    );
  }

  expect(tests.pairs).toMatchObject([
    { status: "touched", operation: "mkdtempSync" },
  ]);

  const impact = comparison({ implementation, tests }, 0, []);
  expect(impact.newPairs).toBe(2);

  // The extra line lowers the test rate from 2/4 to 2/5 without removing a copy.
  expect(impact.rows["Duplicated lines"][1].delta).toBe("0");
  expect(impact.rows["Duplication rate"][1].delta).toBe("-10.00");
  expect(impact.rows.Pairs[1].delta).toBe("0");
});
