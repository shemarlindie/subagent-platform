import assert from "node:assert/strict";

import { test } from "vitest";

import { setup } from "../../app/state/controller-test-harness.ts";
import { delegationTarget, taskProjects } from "./delegation.ts";

test("New task does not reuse a revoked scoped repository", () => {
  const { controller } = setup();

  const projects = [{ repository: "/remaining", kind: "repository" }];

  const state = {
    ...controller.getSnapshot(),
    repository: "/removed",
    projects,
  };

  const dialog = delegationTarget(state, false);

  assert.equal(dialog.repository, "/remaining");
  assert.equal(dialog.revision, "HEAD");

  // Removing the launch target in a chat must not redirect work or restore access.
  const chat = {
    ...state,
    conversation: "chat",
    chatProject: null,
    projectCandidate: state.repository,
    projectCandidateAuto: true,
  };

  assert.equal(delegationTarget(chat, false).repository, undefined);
  assert.deepEqual(taskProjects(chat), projects);
});

test("a parent approval can cover more chat checkouts than the picker lists", () => {
  const { controller } = setup();

  const state = {
    ...controller.getSnapshot(),
    projects: [{ repository: "/elsewhere", kind: "repository" }],
    chatProject: null,
    conversation: "chat",
  };

  assert.equal(delegationTarget(state, false).repository, "/elsewhere");
  state.projects.push({ repository: "/work", kind: "parent" });
  assert.equal(delegationTarget(state, false).repository, undefined);
});
