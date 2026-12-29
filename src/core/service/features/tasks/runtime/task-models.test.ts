import { expect, test, vi } from "vitest";

import type { ModelChoice } from "../../../../shared/providers/types.ts";
import type { Task } from "../../../../shared/tasks/model.ts";
import { TaskModels } from "./task-models.ts";

test("views get a task's last-read models, and each turn's read is announced only on a change", async () => {
  const opus = [{ value: "opus", displayName: "Opus", description: "" }];
  const load = vi.fn<() => Promise<ModelChoice[]>>();
  const changed = vi.fn<(owner: string) => void>();

  const models = new TaskModels(load, changed);

  const turn = (turn: number) => ({ id: "t", owner: "alice", turn }) as Task;

  load.mockRejectedValueOnce(new Error("Not ready")).mockResolvedValue(opus);

  expect(models.current(turn(1))).toBeUndefined();
  await expect(models.read(turn(1))).rejects.toThrow("Not ready");

  await models.read(turn(2));
  expect(models.current(turn(2))).toBe(opus);
  expect(load).toHaveBeenCalledTimes(2);

  await models.read(turn(3));
  expect(load).toHaveBeenCalledTimes(3);
  expect(changed.mock.calls).toEqual([["alice"]]);

  // Without its worktree, the task follows its repository's settings.
  const worktree = { ...turn(3), repository: "/repo", workspace: "/worktree" };
  await models.read(worktree);
  await models.read({ ...worktree, workspace_removed: true });
  expect(load).toHaveBeenCalledTimes(5);
});

test("a late model response cannot repopulate a cleared project", async () => {
  const pending = Promise.withResolvers<ModelChoice[]>();
  const changed = vi.fn();

  const models = new TaskModels(() => pending.promise, changed);

  const task = { id: "one", turn: 1 } as Task;
  const read = models.read(task);
  models.clear();
  pending.resolve([{ value: "old", description: "", displayName: "Old" }]);
  expect(await read).toEqual([]);
  expect(changed).not.toHaveBeenCalled();
});

test("an earlier turn's late read cannot replace the current models", async () => {
  const first = Promise.withResolvers<ModelChoice[]>();
  const current = [{ value: "new", description: "", displayName: "New" }];
  const changed = vi.fn();

  const models = new TaskModels(
    async (task) => (task.turn === 1 ? first.promise : current),
    changed,
  );

  const task = { id: "one", turn: 2 } as Task;
  const late = models.read({ ...task, turn: 1 });
  await models.read(task);
  first.resolve([{ value: "old", description: "", displayName: "Old" }]);
  await late;
  expect(models.current(task)).toEqual(current);
  expect(changed).toHaveBeenCalledTimes(1);
});
