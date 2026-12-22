import assert from "node:assert/strict";

import {
  children,
  command,
  crash,
  folder,
  model,
  reads,
} from "./live-codex-scenarios.mjs";
import { taskServer } from "./live-codex-servers.mjs";
import { panel, report, withPackage } from "./live-package.mjs";
import { sandbox, stopped } from "./live-windows-scenarios.mjs";

const worker = { provider: "codex", model, reasoning_effort: "low" };
const shared = { command, folder, children, crash };

const windows = {
  sandbox: (context) => sandbox(context, worker),
  interrupt: (context) => stopped(context, worker, { by: "interrupt" }),
  service: (context) =>
    stopped(context, worker, { by: "service", findServer: taskServer }),
  approved: (context) =>
    stopped(context, worker, {
      by: "service",
      approved: true,
      findServer: taskServer,
    }),
};

const scenarios = {
  ...shared,
  reads,
  ...(process.platform === "win32" && windows),
};

const selected = process.argv.slice(2);

assert.equal(
  process.env.SUBAGENT_PLATFORM_LIVE_VERIFY,
  "1",
  "Set SUBAGENT_PLATFORM_LIVE_VERIFY=1 to run signed-in qualification.",
);

for (const name of selected) {
  assert.ok(Object.hasOwn(scenarios, name), "Unknown scenario: " + name);
}

await withPackage(async (context) => {
  await panel(context.service, "app_update_settings", {
    set: {
      providers: { codex: { integrations: false, project_config: false } },
    },
  });

  const codex = context.workers.find(({ provider }) => provider === "codex");
  assert.ok(codex, "The packaged service must offer Codex");
  assert.ok(codex.readiness.ready, codex.readiness.message);
  const { executable, version } = codex.readiness.details;
  context.service.executable = executable;
  console.log("Candidate:", executable, version);

  for (const scenario of selected.length
    ? selected
    : Object.keys(process.platform === "darwin" ? shared : scenarios)) {
    await report(
      context,
      codex,
      { scenario, requested_model: model, requested_effort: "low" },
      scenarios[scenario],
    );
  }
});
