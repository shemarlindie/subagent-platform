import assert from "node:assert/strict";

import { expect, test, vi } from "vitest";

import {
  flush,
  setup as setupController,
} from "../../app/state/controller-test-harness.ts";
import type { Project } from "../../app/state/types.ts";
import { projectUndoSteps } from "./project-undo.ts";

const project: Project = {
  repository: "/work/parser",
  name: "Parser tools",
  kind: "repository",
};

function setup() {
  let revision = 0;

  const tool = vi.fn<
    (name: string, args: Record<string, unknown>) => Promise<unknown>
  >(async (name) =>
    name === "app_register_project"
      ? { grant_revision: String(++revision) }
      : undefined,
  );

  const removals = () =>
    tool.mock.calls
      .filter(([name]) => name === "app_remove_project")
      .map(([, args]) => args);

  return {
    tool,
    removals,
    steps: projectUndoSteps({ tool: tool as never, patch: vi.fn() }),
  };
}

test("Undo omits the default folder name on restore and reverses a rename", async () => {
  const { tool, steps } = setup();

  const restore = steps.removal({ ...project, name: "parser" }, null);
  assert.ok(restore);
  await restore.undo();

  expect(tool).toHaveBeenCalledWith("app_register_project", {
    repository: project.repository,
    exact: true,
  });

  const rename = steps.rename(project, " Parser ");
  assert.ok(rename);
  expect(rename.label).toBe("Renamed project “Parser tools” to “Parser”");
  expect(rename.toast).toBeUndefined();
  await rename.undo();

  expect(tool).toHaveBeenCalledWith("app_rename_project", {
    repository: project.repository,
    name: project.name,
  });
});

test("an irreversible removal, a parent grant and an unchanged name leave nothing to undo", () => {
  const { steps } = setup();
  expect(steps.removal(project)).toBeUndefined();
  expect(steps.removal({ ...project, kind: "parent" }, "old")).toBeUndefined();
  expect(steps.rename(project, "Parser tools")).toBeUndefined();
  expect(steps.removal(undefined, "old")).toBeUndefined();
});

test("both Undo and Redo use the approval restored by their matching step", async () => {
  const { tool, steps, removals } = setup();
  const addition = steps.addition(project, "original");
  const removal = steps.removal(project, "original");
  assert.ok(removal);
  expect(addition.label).toBe("Added project “Parser tools”");
  await removal.undo();

  expect(tool).toHaveBeenCalledWith("app_register_project", {
    repository: project.repository,
    exact: true,
    name: project.name,
  });

  await addition.undo();
  await addition.redo();
  await removal.redo();

  expect(removals()).toEqual(
    ["1", "2"].map((grant_revision) => ({
      repository: project.repository,
      grant_revision,
      delete_tasks: false,
    })),
  );
});

test("restoring a replacement does not transfer ownership to an earlier Add", async () => {
  const { steps, removals } = setup();
  const addition = steps.addition(project, "original");
  const removal = steps.removal(project, "replacement");
  assert.ok(removal);
  await removal.undo();
  await addition.undo();
  expect(removals()[0]?.grant_revision).toBe("original");
});

test("a duplicate restore fails before Redo can claim the other approval", async () => {
  const { tool, steps } = setup();
  const removal = steps.removal(project, "original");
  assert.ok(removal);
  tool.mockResolvedValueOnce({});
  await expect(removal.undo()).rejects.toThrow(/already approved/);
});

test("Undo revokes the exact new registration made by Browse in Advanced task", async () => {
  const { controller, transport } = setupController();
  const repository = "/repo/new";
  await controller.start();
  await controller.delegate();
  await flush();

  transport.handler = (name) => {
    if (name === "app_browse_project") return { repository };

    if (name === "app_register_project") {
      return { repository, kind: "repository", grant_revision: "new" };
    }

    return undefined;
  };

  expect(await controller.projects.browseForTask()).toBe(repository);
  controller.dismiss();
  await controller.undo.undo();

  expect(transport.calls).toContainEqual({
    name: "app_remove_project",
    args: { repository, grant_revision: "new", delete_tasks: false },
  });
});
