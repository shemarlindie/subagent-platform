import { randomUUID } from "node:crypto";
import { existsSync } from "node:fs";
import { mkdir, realpath, writeFile } from "node:fs/promises";
import { join } from "node:path";

import { expect, test } from "vitest";

import { task } from "../../../../../dev/service/fixture-provider-test-helpers.ts";
import { testDirectory } from "../../../../../tests/support/helpers.ts";
import { NativeRequestError } from "./app-server-client.ts";
import { childResult } from "./child-result.ts";
import { deleteSessionTree, sessionTree } from "./session-tree.ts";

type Client = Parameters<typeof deleteSessionTree>[0];

function session(home = "/codex") {
  const root = randomUUID();

  const path = (id: string) =>
    join(home, "sessions", "rollout-" + id + ".jsonl");

  const target = task();
  target.provider_options = { codex: { effective: { home } } };
  target.session_id = root;
  target.session_state_ref = path(root);

  const thread = {
    id: root,
    path: path(root),
    cwd: target.repository,
    parentThreadId: null,
  };

  const row = (id: string, owner = root, sourceParent = owner) => ({
    id,
    path: path(id),
    parentThreadId: owner,
    source: { subAgent: { thread_spawn: { parent_thread_id: sourceParent } } },
  });

  const connect = (request: Client["request"]): Client => ({
    home,
    reportedHome: home,
    request,
  });

  return { root, target, thread, row, connect };
}

test("subtree verification follows archived parents and every cursor before it accepts a child", async () => {
  const { root, target, thread, row, connect } = session();
  const parent = randomUUID();
  const leaf = randomUUID();
  target.session_deletion_version = "unreadable";
  let nativeParent = parent;

  const siblings = Array.from({ length: 100 }, () => row(randomUUID()));

  const client = connect(async (method, params) => {
    if (method === "thread/read") return { thread };

    expect(params.ancestorThreadId).toBe(root);

    if (params.archived) {
      return { data: [row(parent)], nextCursor: null };
    }

    if (!params.cursor) return { data: siblings, nextCursor: "next" };

    return { data: [row(leaf, parent, nativeParent)], nextCursor: null };
  });

  const preview = await sessionTree(client, target);

  expect(preview.tree.children).toEqual(
    [leaf, parent, ...siblings.map((child) => child.id)].sort(),
  );

  nativeParent = root;

  await expect(sessionTree(client, target)).rejects.toThrow(
    /verify every child/,
  );
});

test("a missing rollout keeps its indexed tree retryable and absence requires a visible control", async () => {
  const { root, target, thread, connect } = session(
    join("/codex-test", randomUUID()),
  );

  const control = randomUUID();
  const identity = { id: root, path: thread.path };

  target.session_deletion_version = JSON.stringify({
    root: identity,
    ref: thread.path,
    children: [],
  });

  let indexed = true;
  let visible = true;
  const other = { id: control, path: "/control" };

  const client = connect(async (method, params) => {
    if (method === "thread/read") {
      throw new NativeRequestError(-32600, "thread not loaded: " + root);
    }

    if (params.limit === 1) return { data: [other] };
    const ids = params.includedThreadIds;
    const data = [];

    if (!params.archived && Array.isArray(ids)) {
      if (indexed && ids.includes(root)) data.push(identity);
      if (visible && ids.includes(control)) data.push(other);
    }

    return { data, nextCursor: null };
  });

  const partial = await sessionTree(client, target);
  expect(partial.tree.absent).toBeUndefined();
  expect(partial.version).not.toBe(target.session_deletion_version);
  indexed = false;
  const absent = await sessionTree(client, target);
  expect(absent.tree.absent).toBe(true);
  expect(absent.version).not.toBe(partial.version);
  visible = false;

  await expect(sessionTree(client, target)).rejects.toThrow(
    /verify its absence/,
  );

  target.session_deletion_version = "unreadable";

  await expect(sessionTree(client, target)).rejects.toThrow(
    /thread not loaded/,
  );
});

test("child lookup only reads the requested completed turn of a verified descendant", async () => {
  const { root, target, thread, row, connect } = session();
  const child = randomUUID();
  const turn = randomUUID();
  const pending = randomUUID();
  const calls: string[] = [];

  const client = connect(async (method, params) => {
    calls.push(method);

    switch (method) {
      case "thread/read":
        return { thread };
      case "thread/list":
        expect(params.ancestorThreadId).toBe(root);

        return {
          data: params.archived ? [] : [row(child)],
          nextCursor: null,
        };
      case "thread/turns/list":
        expect(params.threadId).toBe(child);

        return {
          data: [
            { id: pending, status: "inProgress" },
            { id: turn, status: "completed" },
          ],
          nextCursor: null,
        };
      case "thread/items/list":
        expect(params).toMatchObject({ threadId: child, turnId: turn });

        return {
          data: [
            {
              turnId: turn,
              item: {
                id: "answer",
                type: "agentMessage",
                phase: "final_answer",
                text: "exact answer",
              },
            },
          ],
          nextCursor: null,
        };
      default:
        throw new Error("Unexpected native request: " + method);
    }
  });

  const lookup = (args: Record<string, string>) =>
    childResult(client, target, args);

  expect((await lookup({ thread_id: randomUUID() })).success).toBe(false);
  expect(calls).not.toContain("thread/turns/list");
  expect((await lookup({ thread_id: child })).success).toBe(false);
  expect(calls).not.toContain("thread/items/list");

  expect(await lookup({ thread_id: child, turn_id: turn })).toEqual({
    success: true,
    contentItems: [{ type: "inputText", text: "exact answer" }],
  });
});

test("a deletion retry cleans up generated images even for an already removed child", async (t) => {
  const home = await realpath(await testDirectory(t, "codex-home-"));
  const { root, target, thread, row, connect } = session(home);
  const child = randomUUID();
  const removed = randomUUID();
  const other = randomUUID();
  const images = (id: string) => join(home, "generated_images", id);

  for (const id of [root, child, removed, other]) {
    await mkdir(images(id), { recursive: true });
    await writeFile(join(images(id), "image.png"), "image");
  }

  let children = [row(child), row(removed)];

  const client = connect(async (method, params) => {
    if (method === "thread/read") {
      if (params.threadId === root) return { thread };
      throw new NativeRequestError(-32600, "thread not found: " + removed);
    }

    if (method === "thread/delete") {
      queueMicrotask(() => {
        for (const threadId of [root, child]) {
          client.onNotification?.("thread/deleted", { threadId });
        }
      });

      return {};
    }

    const rows = params.includedThreadIds ? [thread] : children;

    return { data: params.archived ? [] : rows, nextCursor: null };
  });

  const { version } = await sessionTree(client, target);
  target.session_deletion_version = version;
  children = [row(child)];
  const retry = await sessionTree(client, target);
  expect(retry.tree.children).toEqual([child, removed]);
  expect(retry.version).not.toBe(version);
  target.session_deletion_version = retry.version;
  await deleteSessionTree(client, target, retry.version);

  expect(existsSync(images(root))).toBe(false);
  expect(existsSync(images(child))).toBe(false);
  expect(existsSync(images(removed))).toBe(false);
  expect(existsSync(images(other))).toBe(true);
});
