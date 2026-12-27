import assert from "node:assert/strict";
import { mkdir, rename } from "node:fs/promises";
import { join } from "node:path";

import { test } from "vitest";

import { Store } from "../tasks/storage/store.ts";
import { checkoutIdentity, ProjectApprovals } from "./approvals.ts";
import { projectFixture } from "./projects-test-harness.ts";

test("a checkout's server choice survives restart only for its owner and while access remains", async (t) => {
  const { dir, repo, db, projects } = await projectFixture(t);
  const repository = await repo("source");
  const key = { owner: "one", provider: "claude", repository };
  const identity = checkoutIdentity(repository);
  await projects.register(dir, "parent");
  await projects.register(repository);
  const { approvals } = projects;
  assert.deepEqual(approvals.list("one"), []);
  approvals.allow(key, identity, undefined, false);
  assert.equal(approvals.get({ ...key, owner: "other" }, identity), undefined);

  assert.equal(
    approvals.get({ ...key, provider: "other" }, identity),
    undefined,
  );

  assert.throws(
    () => approvals.allow(key, identity, undefined, true),
    /changed/,
  );

  const other = new Store(db);

  try {
    const reopened = new ProjectApprovals(other.database);
    const choice = reopened.get(key, identity);
    assert.equal(choice?.servers, false);
    reopened.change(key, choice.version, true);
    assert.throws(() => approvals.change(key, choice.version, null), /changed/);
  } finally {
    other.close();
  }

  projects.remove(repository);
  assert.equal(approvals.get(key, identity)?.servers, true);
  projects.remove(dir);
  await projects.register(repository);
  assert.equal(approvals.get(key, identity), undefined);

  approvals.allow(key, identity, undefined, true);
  await rename(repository, join(dir, "moved"));
  await mkdir(repository);
  assert.equal(approvals.get(key, checkoutIdentity(repository)), undefined);
  assert.deepEqual(approvals.list("one"), []);
});
