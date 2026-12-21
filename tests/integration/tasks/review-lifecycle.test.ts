import assert from "node:assert/strict";
import { execFile, execFileSync } from "node:child_process";
import { readdir, realpath } from "node:fs/promises";
import { createServer } from "node:http";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { promisify } from "node:util";

import { test } from "vitest";

import { Projects } from "../../../src/core/service/features/projects/projects.ts";
import { Store } from "../../../src/core/service/features/tasks/storage/store.ts";
import { Workspaces } from "../../../src/core/service/features/workspaces/workspace.ts";
import {
  startSchema,
  type Task,
} from "../../../src/core/shared/tasks/model.ts";
import { listenOnFreePort, testDirectory } from "../../support/helpers.ts";
import { copyCommittedRepository } from "../../support/repository-test-harness.ts";
import { serviceEnv } from "../../support/service.ts";

const exec = promisify(execFile);

test(
  "listener collision fails before persisted task recovery or queued worktree creation",
  { timeout: 20000 },
  async (t) => {
    const dir = await realpath(await testDirectory(t, "review-lifecycle-"));
    const repository = join(dir, "repository");
    const data = join(dir, "data");
    await copyCommittedRepository(repository);

    const store = new Store(join(data, "service.sqlite"));

    const projects = new Projects(
      store.database,
      new Workspaces(join(data, "worktrees"), []),
    );

    await projects.register(repository);

    for (const status of ["running", "queued"] as const) {
      const timestamp = new Date().toISOString();

      const task: Task = {
        ...startSchema.parse({
          provider: "claude",
          workspace_strategy: "worktree",
          description: "Review [input]",
          repository,
        }),
        id: `task_collision_${status}`,
        title: "Review [input]",
        owner: "owner",
        status,
        created_at: timestamp,
        updated_at: timestamp,
        created_by: "user",
        pending_steers: [],
        queue: [],
        turn: 1,
        runtime_ms: 0,
      };

      store.save(task);
      store.eventOpaque(task, "task.created");
    }

    const before = store.all();

    const beforeEvents = before.map((task) =>
      store.events(task.id, task.owner),
    );

    store.close();

    const reservation = createServer();
    const port = await listenOnFreePort(reservation);

    t.onTestFinished(
      () =>
        new Promise<void>((done, reject) =>
          reservation.close((error) => (error ? reject(error) : done())),
        ),
    );

    await assert.rejects(
      exec(
        process.execPath,
        [fileURLToPath(new URL("../../../dist/main.js", import.meta.url))],
        {
          // Even if startup wrongly runs the queued turn, it cannot call a model.
          env: serviceEnv(
            { data, port },
            {
              SUBAGENT_PLATFORM_CLAUDE_PATH: join(dir, "missing-claude"),
            },
          ),
          timeout: 15000,
        },
      ),
      (error: { stderr: string }) => {
        // The conflict reads as a message naming the port, without a stack.
        assert.match(
          error.stderr,
          new RegExp(`Port ${port} is already in use`),
        );

        assert.doesNotMatch(error.stderr, /\n\s+at /);

        return true;
      },
    );

    const reopened = new Store(join(data, "service.sqlite"));

    try {
      assert.deepEqual(reopened.all(), before);

      assert.deepEqual(
        before.map((task) => reopened.events(task.id, task.owner)),
        beforeEvents,
      );
    } finally {
      reopened.close();
    }

    const worktrees = await readdir(join(data, "worktrees")).catch(
      (error: NodeJS.ErrnoException) => {
        if (error.code === "ENOENT") return [];
        throw error;
      },
    );

    assert.deepEqual(worktrees, []);

    assert.equal(
      execFileSync(
        "git",
        ["-C", repository, "worktree", "list", "--porcelain"],
        { encoding: "utf8" },
      ).match(/^worktree /gm)?.length,
      1,
    );
  },
);
