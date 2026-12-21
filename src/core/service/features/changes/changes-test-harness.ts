import { mkdir } from "node:fs/promises";
import { join } from "node:path";

import { structuredPatch } from "diff";
import type { TestContext } from "vitest";

import { testDirectory } from "../../../../../tests/support/helpers.ts";
import { startSchema, type Task } from "../../../shared/tasks/model.ts";
import type { FileEdit } from "../providers/types.ts";
import { Store } from "../tasks/storage/store.ts";
import { Changes } from "./changes.ts";

/** A saved task and its recorded edits in a disposable SQLite database. */
export async function changesFixture(context: TestContext) {
  const directory = await testDirectory(context, "recorded-changes-");
  const workspace = join(directory, "workspace");
  await mkdir(workspace);
  const database = join(directory, "state.sqlite");
  let store = new Store(database);
  context.onTestFinished(() => store.close());
  let changes = new Changes(store);

  const task: Task = {
    ...startSchema.parse({
      provider: "claude",
      repository: workspace,
      description: "Record edits",
    }),
    id: "changes",
    title: "Record edits",
    owner: "alice",
    status: "running",
    workspace,
    created_at: "2026-10-17T00:00:00.000Z",
    updated_at: "2026-10-17T00:00:00.000Z",
    created_by: "user",
    pending_steers: [],
    queue: [],
    turn: 1,
    runtime_ms: 0,
  };

  store.save(task);

  return {
    directory,
    workspace,
    task,
    get store() {
      return store;
    },
    get changes() {
      return changes;
    },
    restart() {
      store.close();
      store = new Store(database);
      changes = new Changes(store);
    },
  };
}

export function edit(
  path: string,
  before = "before\n",
  after = "after\n",
  flags: Partial<Pick<FileEdit, "created" | "deleted" | "source">> = {},
): FileEdit {
  return {
    path,
    hunks: structuredPatch(path, path, before, after).hunks,
    source: "tool",
    ...flags,
  };
}
