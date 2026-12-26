import { mkdir, writeFile } from "node:fs/promises";
import { delimiter, join } from "node:path";

import { vi } from "vitest";

import {
  setup,
  until,
} from "../../../../core/service/features/tasks/runtime/control-test-harness.ts";
import type { Store } from "../../../../core/service/features/tasks/storage/store.ts";
import { installCodex } from "../../../cli-test-harness.ts";
import { codexRegistration } from "../registration.ts";

/** Run the registered Codex provider against a disposable native protocol fixture. */
export async function setupCodex() {
  const { c, dir, db, repo, store } = await setup();

  await installCodex(dir);
  vi.stubEnv("PATH", dir + delimiter + process.env.PATH);
  vi.stubEnv("HOME", dir);
  if (process.platform === "win32") vi.stubEnv("USERPROFILE", dir);
  vi.stubEnv("CODEX_HOME", undefined);
  const home = join(dir, ".codex");
  await mkdir(home, { recursive: true });
  await writeFile(join(home, "fixture-trust"), "trusted");
  const mode = join(dir, "discovery-mode");
  const provider = codexRegistration.create(store, dir);
  c.providers.set("codex", provider);

  const input = {
    provider: "codex",
    repository: repo,
    workspace_strategy: "current_repo",
    description: "Inspect the workspace",
    model: "first",
  };

  return { c, store, provider, mode, db, dir, input };
}

export async function finished(store: Store, id: string, turn = 1) {
  await until(() => {
    const task = store.get(id, "alice");

    if (task.project_review) {
      throw new Error(
        "Unexpected project review " + JSON.stringify(task.project_review),
      );
    }

    return task.turn === turn && ["completed", "failed"].includes(task.status);
  });

  return store.get(id, "alice");
}
