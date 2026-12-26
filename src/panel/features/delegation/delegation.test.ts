import assert from "node:assert/strict";

import { test } from "vitest";

import { setup } from "../../app/state/controller-test-harness.ts";
import { delegationTarget, taskProjects } from "./delegation.ts";

test("New task does not reuse a revoked scoped repository", () => {
  const { controller } = setup();

  const state = { ...controller.getSnapshot(), repository: "/removed" };
  const projects = [{ repository: "/remaining", kind: "repository" }];
  const dialog = delegationTarget(state, projects, false);

  assert.equal(dialog.repository, "/remaining");
  assert.equal(dialog.revision, "HEAD");

  // Removing the launch target in a chat must not redirect work or restore access.
  const chat = {
    ...state,
    conversation: "chat",
    chatProject: null,
    projectCandidate: state.repository,
    projectCandidateAuto: true,
    projects,
  };

  assert.equal(delegationTarget(chat, projects, false).repository, undefined);
  assert.deepEqual(taskProjects(chat), projects);
});
