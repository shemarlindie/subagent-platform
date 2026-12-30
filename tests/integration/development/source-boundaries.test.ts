import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { mkdirSync, writeFileSync } from "node:fs";
import { dirname, join, posix, resolve } from "node:path";

import { test, type TestContext } from "vitest";

import { testDirectory } from "../../support/helpers.ts";

type Diagnostic = { code: string; labels: { span: { line: number } }[] };

/** Check all forms in one file and match every violation to its import. */
async function checkImports(
  t: TestContext,
  path: string,
  allowed: string[],
  forbidden: string[],
) {
  const root = await testDirectory(t, "source-boundaries-");
  const file = join(root, path);
  mkdirSync(dirname(file), { recursive: true });
  writeFileSync(file, [...allowed, ...forbidden].join("\n"));

  writeFileSync(
    join(root, ".oxlintrc.json"),
    JSON.stringify({
      jsPlugins: [resolve("scripts/lint/project-plugin.mjs")],
      categories: { correctness: "off" },
      rules: { "project/source-boundaries": "error" },
    }),
  );

  const lines = lint(root, path, "source-boundaries");

  assert.deepEqual(
    lines,
    forbidden.map((_, i) => allowed.length + i + 1),
    path,
  );
}

function lint(root: string, path: string, rule: string, args: string[] = []) {
  const { stdout, status } = spawnSync(
    process.execPath,
    [
      resolve("node_modules/oxlint/bin/oxlint"),
      ...args,
      "--format",
      "json",
      path,
    ],
    { cwd: root, encoding: "utf8" },
  );

  const { diagnostics } = JSON.parse(stdout) as { diagnostics: Diagnostic[] };
  assert.equal(status, diagnostics.length ? 1 : 0, stdout);

  return diagnostics
    .map(({ code, labels }) => {
      assert.equal(code, `project(${rule})`, stdout);
      assert.ok(labels[0]);

      return labels[0].span.line;
    })
    .sort((a, b) => a - b);
}

function importForms(target: string, name: string) {
  return [
    `import "${target}";`,
    `export * from "${target}";`,
    `export { ${name}Export } from "${target}";`,
    `import("${target}");`,
    "import(`" + target + "`);",
    `export type ${name}Type = import("${target}").Thing;`,
    `import type { ${name} } from "${target}"; export type { ${name} };`,
  ];
}

test("production boundaries reject each forbidden dependency target", async (t) => {
  for (const [filePath, targets] of [
    [
      "src/core/service/features/tasks/runtime/example.ts",
      [
        "../../../../../panel/app/app.ts",
        "../../../../../../dev/service/fixture-provider.ts",
        "../../../../../../tests/support/helpers.ts",
        "./control.test.ts",
      ],
    ],
    [
      "src/panel/features/tasks/chat/example.ts",
      [
        "../../../../core/service/platform/panel/panel.ts",
        "../../../../../dev/panel/scenarios/fixtures.ts",
        "../../../../../tests/support/helpers.ts",
        "../../../app/state/controller-test-harness.ts",
        "node:fs",
        "fs/promises",
      ],
    ],
    [
      "src/core/shared/tasks/example.ts",
      [
        "../../service/features/tasks/runtime/control.ts",
        "../../../panel/app/state/controller.ts",
        "../../../../dev/panel/scenarios/fixtures.ts",
        "../../../../tests/support/helpers.ts",
        "node:path",
        "path",
        "@anthropic-ai/claude-agent-sdk",
        "drizzle-orm/sqlite-core",
      ],
    ],
  ] as const) {
    await checkImports(
      t,
      filePath,
      [],
      targets.map((target) => `import "${target}";`),
    );
  }
});

test("every supported import syntax enforces the same ownership boundary", async (t) => {
  await checkImports(
    t,
    "src/core/service/features/tasks/runtime/example.ts",
    importForms("./control.ts", "Allowed"),
    importForms("../../../../../panel/app/app.ts", "Forbidden"),
  );
});

test("only the Claude-owned shared contract can import SDK types, and never SDK values", async (t) => {
  const sdk = "@anthropic-ai/claude-agent-sdk";

  const types = [
    `import type { Thing } from "${sdk}";`,
    `import { type Another } from "${sdk}";`,
    `export type { Thing } from "${sdk}";`,
    `type Value = import("${sdk}").Thing;`,
  ];

  await checkImports(t, "src/providers/claude/shared/events.ts", types, [
    `import { Runtime } from "${sdk}";`,
  ]);

  await checkImports(t, "src/core/shared/events/types.ts", [], types);
});

test("production imports follow owner and runtime boundaries", async (t) => {
  const core = "src/core/service/example.ts";
  const shared = "src/core/shared/example.ts";
  const provider = "src/providers/example/service/example.ts";
  const other = "src/providers/other/shared/example.ts";
  const host = "src/hosts/example/service/example.ts";
  const panel = "src/panel/example.ts";
  const main = "src/main.ts";

  for (const [file, allowed, forbidden] of [
    [core, [shared], [provider, host, main]],
    [provider, [core], [host, other, main]],
    [host, [core, provider], ["src/hosts/other/service/example.ts", main]],
    [panel, [shared], [core, other, main]],
    ["src/panel/app/app.ts", [shared, other], [provider, host, main]],
    [main, [core, provider, host], [panel]],
  ] as const) {
    const statement = (target: string) =>
      `import "./${posix.relative(posix.dirname(file), target)}";`;

    await checkImports(
      t,
      file,
      allowed.map(statement),
      forbidden.map(statement),
    );
  }
});

test("lint requires relative imports to name their source file", async (t) => {
  const root = await testDirectory(t, "relative-imports-");
  writeFileSync(join(root, "view.tsx"), "export type View = string;");
  writeFileSync(join(root, "icon.svg"), "<svg/>");

  writeFileSync(
    join(root, "entry.ts"),
    [
      'import "./view.tsx";',
      'import "./icon.svg?raw";',
      'import "package/view.js";',
      "",
      'export * from "./view";',
      'export const view = import("./view.js");',
      'export type View = import("./view.ts").View;',
      "export const loadView = () => import(`./view.js`);",
      "export const loadNamed = (name: string) => import(`./${name}.tsx`);",
    ].join("\n"),
  );

  const lines = lint(root, "entry.ts", "relative-imports", [
    "-c",
    resolve(".oxlintrc.json"),
  ]);

  assert.deepEqual(lines, [5, 6, 7, 8]);
});
