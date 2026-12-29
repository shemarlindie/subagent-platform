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

test.each(["clear", "new turn"])(
  "a late read after %s returns to its caller without replacing displayed models",
  async (change) => {
    const first = Promise.withResolvers<ModelChoice[]>();
    const previous = [{ value: "old", description: "", displayName: "Old" }];
    const current = [{ value: "new", description: "", displayName: "New" }];
    const changed = vi.fn();

    const load = vi
      .fn<() => Promise<ModelChoice[]>>()
      .mockReturnValueOnce(first.promise)
      .mockResolvedValue(current);

    const models = new TaskModels(load, changed);
    const task = { id: "one", turn: 1 } as Task;
    const late = models.read(task);
    const next = { ...task, turn: 2 };

    if (change === "clear") models.clear();
    else await models.read(next);

    first.resolve(previous);
    expect(await late).toEqual(previous);

    expect(models.current(next)).toEqual(
      change === "clear" ? undefined : current,
    );

    expect(changed).toHaveBeenCalledTimes(change === "clear" ? 0 : 1);
  },
);
