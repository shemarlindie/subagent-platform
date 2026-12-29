import assert from "node:assert/strict";
import { mkdir } from "node:fs/promises";
import { join } from "node:path";
import { pathToFileURL } from "node:url";

import { test, type TestContext } from "vitest";

import { testHost } from "../../../../../tests/support/helpers.ts";
import { testDirectoryLinks } from "../../../../../tests/support/links.ts";
import { startSchema, type Task } from "../../../shared/tasks/model.ts";
import type { ReadCompletedPaging } from "../../../shared/tasks/read-completed-pages.ts";
import { projectFixture } from "../../features/projects/projects-test-harness.ts";
import { Control } from "../../features/tasks/runtime/control.ts";
import { definitions, withConversation } from "../server/tools.ts";
import type { AnyTool } from "../server/tools/definition.ts";
import {
  panelTaskList,
  panelTasks,
  resolvePanelContext,
  taskPanelContext,
} from "./panel-context.ts";

/** The host hints a tool declares. The panel entrypoint always takes panel hints. */
function hints(name: string) {
  const tools: Record<string, AnyTool> = definitions(
    {} as Control,
    "alice",
    testHost,
  );

  return name === "open_subagent_platform"
    ? "panel"
    : tools[name]?.conversation;
}

async function fixture(t: TestContext) {
  const {
    dir,
    store,
    workspaces,
    projects,
    repo: createRepo,
  } = await projectFixture(t);

  const c = new Control(store, workspaces, new Map());
  c.projects = projects;
  t.onTestFinished(() => c.close());

  const repo = async (name: string, approved = true) => {
    const path = await createRepo(name);
    if (approved) await projects.register(path);

    return path;
  };

  const seed = (
    id: string,
    repository: string,
    overrides: Partial<Task> = {},
  ) => {
    const task: Task = {
      ...startSchema.parse({
        provider: "claude",
        description: "Review",
        repository,
      }),
      id,
      title: "Review",
      owner: "alice",
      status: "running",
      created_at: "2026-01-01T00:00:00.000Z",
      updated_at: "2026-01-01T00:00:00.000Z",
      created_by: "user",
      pending_steers: [],
      queue: [],
      turn: 0,
      runtime_ms: 0,
      ...overrides,
    };

    store.save(task);

    return task;
  };

  return { dir, c, projects, repo, seed };
}

test("chat defaults use the latest owned task only for a single eligible checkout", async (t) => {
  const f = await fixture(t);

  const a = await f.repo("a");
  const b = await f.repo("b");

  f.seed("old", a, {
    conversation_id: "chat-a",
    revision: "old",
    created_at: "2026-01-01",
  });

  f.seed("latest", a, {
    conversation_id: "chat-a",
    revision: "feature",
    created_at: "2026-01-02",
  });

  f.seed("other-chat", b, {
    conversation_id: "chat-b",
    created_at: "2026-01-03",
  });

  f.seed("other-owner", b, {
    owner: "bob",
    conversation_id: "chat-a",
    created_at: "2026-01-04",
  });

  f.seed("deleted", join(f.dir, "deleted"), {
    conversation_id: "chat-a",
    project: a,
  });

  f.seed("unapproved", await f.repo("unapproved", false), {
    conversation_id: "chat-a",
  });

  assert.deepEqual(
    await resolvePanelContext(f.c, "alice", { conversation_id: "chat-a" }),
    {
      panel_scope: {
        conversation_id: "chat-a",
        repository: a,
        revision: "feature",
      },
    },
  );

  const hint = {
    conversation_id: "chat-a",
    host_directory: pathToFileURL(a).href,
  };

  // Later work in a different checkout must not replace the session's revision.
  f.seed("linked", b, {
    conversation_id: "chat-a",
    project: a,
    created_at: "2026-01-05",
  });

  for (const session of [false, true]) {
    const context = await resolvePanelContext(f.c, "alice", hint, session);

    assert.deepEqual(context.panel_scope, {
      conversation_id: "chat-a",
      repository: a,
      revision: session ? "feature" : "HEAD",
    });
  }

  const source = await f.repo("source", false);

  const fresh = await resolvePanelContext(
    f.c,
    "alice",
    { ...hint, host_directory: pathToFileURL(source).href },
    true,
  );

  assert.deepEqual(fresh.panel_scope, { conversation_id: "chat-a" });
  assert.equal(fresh.panel_project_candidate?.repository, source);

  assert.deepEqual(
    (await resolvePanelContext(f.c, "alice", { conversation_id: "chat-a" }))
      .panel_scope,
    { conversation_id: "chat-a" },
  );

  for (const args of [
    {},
    { conversation_id: null },
    { conversation_id: "new-chat" },
  ]) {
    assert.deepEqual(await resolvePanelContext(f.c, "alice", args), {
      panel_scope: { conversation_id: args.conversation_id ?? null },
    });
  }

  assert.deepEqual(
    await resolvePanelContext(f.c, "alice", {
      conversation_id: "chat-a",
      repository: b,
    }),
    {
      panel_scope: {
        conversation_id: "chat-a",
        repository: b,
        revision: "HEAD",
      },
    },
  );

  assert.deepEqual(
    await resolvePanelContext(f.c, "alice", {
      conversation_id: "chat-a",
      repository: b,
      revision: "custom",
    }),
    {
      panel_scope: {
        conversation_id: "chat-a",
        repository: b,
        revision: "custom",
      },
    },
  );
});

test("a chat list keeps linked and omitted projects and rejects included tasks from another chat or owner", async (t) => {
  const f = await fixture(t);
  const a = join(f.dir, "a");
  const b = join(f.dir, "b");
  f.seed("active", a, { conversation_id: "chat-a" });
  f.seed("other-chat", a, { conversation_id: "chat-b" });
  f.seed("other-owner", a, { owner: "bob", conversation_id: "chat-a" });
  const linked = join(f.dir, "linked");
  f.seed("linked", linked, { conversation_id: "chat-a", project: b });

  const c = join(f.dir, "c");

  f.seed("done", c, {
    conversation_id: "chat-a",
    status: "completed",
    created_at: "2025-12-01",
  });

  const filters = {
    conversation: "chat-a",
    include: ["other-chat", "other-owner"],
  };

  for (const mode of ["none", "page", "all"] as const) {
    const list = panelTaskList(f.c, "alice", filters, mode, {
      search: "absent://task",
    });

    assert.deepEqual(
      list.tasks.map((task) => task.id),
      ["linked", "active", ...(mode === "all" ? ["done"] : [])],
    );

    if (mode !== "all") assert.deepEqual(list.read_completed, { [c]: 1 });
  }
});

test("an unavailable history default does not prevent choosing a different project", async (t) => {
  const f = await fixture(t);

  const old = await f.repo("removed");
  const active = await f.repo("active");

  f.seed("old-task", old, { conversation_id: "chat-a" });

  f.c.store.database.client
    .prepare("DELETE FROM project_roots WHERE path=?")
    .run(old);

  assert.deepEqual(
    await resolvePanelContext(f.c, "alice", { conversation_id: "chat-a" }),
    {
      panel_scope: { conversation_id: "chat-a" },
    },
  );

  assert.equal(
    (
      await resolvePanelContext(f.c, "alice", {
        conversation_id: "chat-a",
        repository: active,
      })
    ).panel_scope.repository,
    active,
  );

  await assert.rejects(
    resolvePanelContext(f.c, "alice", { repository: old }),
    /outside allowed roots/,
  );

  await assert.rejects(
    resolvePanelContext(f.c, "alice", { task_id: "old-task" }),
    /outside allowed roots/,
  );
});

testDirectoryLinks(
  "task selection checks ownership and rejects conflicting scope",
  async (linkDirectory, t) => {
    const f = await fixture(t);

    const a = await f.repo("a");
    const b = await f.repo("b");

    const selected = f.seed("selected", a, {
      conversation_id: "chat-a",
      revision: "feature",
    });

    f.seed("private", a, { owner: "bob" });

    await assert.rejects(
      resolvePanelContext(f.c, "alice", { task_id: "private" }),
      /Task not found/,
    );

    await assert.rejects(
      resolvePanelContext(f.c, "alice", {
        task_id: "selected",
        conversation_id: "chat-b",
      }),
      /different conversation/,
    );

    await assert.rejects(
      resolvePanelContext(f.c, "alice", { task_id: "selected", repository: b }),
      /different repository/,
    );

    await assert.rejects(
      resolvePanelContext(f.c, "alice", {
        task_id: "selected",
        revision: "HEAD",
      }),
      /different revision/,
    );

    assert.deepEqual(
      await resolvePanelContext(f.c, "alice", { task_id: "selected" }),
      taskPanelContext(selected),
    );

    selected.status = "completed";
    f.c.store.save(selected);

    assert.equal(
      (await resolvePanelContext(f.c, "alice", { task_id: selected.id }))
        .panel_selection?.tab,
      "chat",
    );

    const alias = join(f.dir, "alias");
    await linkDirectory(a, alias);

    assert.equal(
      (
        await resolvePanelContext(f.c, "alice", {
          task_id: selected.id,
          repository: alias,
        })
      ).panel_scope.repository,
      a,
    );
  },
);

testDirectoryLinks(
  "sandbox directory hints resolve approved Git roots without granting access",
  async (linkDirectory, t) => {
    const f = await fixture(t);

    const a = await f.repo("approved repo");
    const b = await f.repo("unapproved", false);

    await mkdir(join(a, "src"));
    const alias = join(f.dir, "approved alias");
    await linkDirectory(a, alias);

    const host_directory = pathToFileURL(join(alias, "src")).href;

    assert.deepEqual(
      await resolvePanelContext(f.c, "alice", { host_directory }),
      {
        panel_scope: { conversation_id: null, repository: a, revision: "HEAD" },
      },
    );

    for (const directory of [
      pathToFileURL(b).href,
      "file://remote-host/repo",
      "https://host/repo",
      a,
      "relative/path",
      "file:///nonexistent",
    ]) {
      const context = await resolvePanelContext(f.c, "alice", {
        host_directory: directory,
      });

      assert.deepEqual(
        context.panel_scope,
        { conversation_id: null },
        directory,
      );

      assert.equal(
        context.panel_project_candidate?.repository,
        directory === pathToFileURL(b).href ? b : undefined,
        directory,
      );
    }

    assert.deepEqual(
      f.projects.list().map((p) => p.repository),
      [a],
    );

    await assert.rejects(
      resolvePanelContext(f.c, "alice", { repository: b, host_directory }),
      /outside allowed roots/,
    );

    f.seed("selected", b);

    await assert.rejects(
      resolvePanelContext(f.c, "alice", {
        task_id: "selected",
        host_directory,
      }),
      /outside allowed roots/,
    );

    f.seed("fallback", a, { conversation_id: "chat-a", revision: "feature" });

    assert.deepEqual(
      await resolvePanelContext(f.c, "alice", {
        conversation_id: "chat-a",
        host_directory: pathToFileURL(b).href,
      }),
      {
        panel_project_candidate: {
          repository: b,
          git: "no_commits",
          auto_register: true,
        },
        panel_scope: {
          conversation_id: "chat-a",
          repository: a,
          revision: "feature",
        },
      },
    );
  },
);

test("host correlation honors explicit values and isolates supported tools", () => {
  const host = { conversation: "session", directory: "file:///project" };

  for (const name of [
    "start_task",
    "app_start_task",
    "list_tasks",
    "open_subagent_platform",
    "get_panel_context",
  ]) {
    assert.equal(
      withConversation(hints(name), {}, host).conversation_id,
      "session",
    );

    for (const conversation_id of ["explicit", null]) {
      assert.equal(
        withConversation(hints(name), { conversation_id }, host)
          .conversation_id,
        conversation_id,
      );
    }
  }

  for (const conversation of ["", "   ", "x".repeat(257)]) {
    assert.equal(
      withConversation(hints("list_tasks"), {}, { conversation })
        .conversation_id,
      undefined,
    );
  }

  assert.deepEqual(
    withConversation(hints("get_task"), { task_id: "owned" }, host),
    { task_id: "owned" },
  );

  assert.equal(
    withConversation(hints("start_task"), {}, host).host_directory,
    undefined,
  );

  for (const name of ["open_subagent_platform", "get_panel_context"]) {
    for (const conversation_id of [null, "another-chat"]) {
      assert.deepEqual(
        withConversation(hints(name), { conversation_id }, host),
        {
          conversation_id,
        },
      );
    }

    assert.equal(
      withConversation(
        hints(name),
        { conversation_id: host.conversation },
        host,
      ).host_directory,
      host.directory,
    );

    assert.equal(
      withConversation(hints(name), {}, host).host_directory,
      "file:///project",
    );

    assert.equal(
      withConversation(
        hints(name),
        { host_directory: "file:///explicit" },
        host,
      ).host_directory,
      "file:///explicit",
    );
  }
});

test("an unregistered chat Git root is an add-project candidate without granting repository access", async (t) => {
  const f = await fixture(t);
  const repository = await f.repo("chat-project", false);
  await mkdir(join(repository, "src"));

  const context = await resolvePanelContext(f.c, "alice", {
    conversation_id: "new-chat",
    host_directory: pathToFileURL(join(repository, "src")).href,
  });

  assert.deepEqual(context, {
    panel_scope: { conversation_id: "new-chat" },
    panel_project_candidate: {
      repository,
      git: "no_commits",
      auto_register: true,
    },
  });

  assert.deepEqual(f.projects.list(), []);

  await assert.rejects(f.projects.resolve(repository), /outside allowed roots/);
});

test("explicit task panels ignore ambient chat and directory but reject explicit conflicts", async (t) => {
  const f = await fixture(t);
  const repository = await f.repo("task-repo");

  const host = {
    conversation: "ambient-chat",
    directory: "file:///unrelated-project",
  };

  for (const selected of [
    f.seed("task-owner-without-conversation-id", repository),
    f.seed("another-chat", repository, { conversation_id: "task-chat" }),
  ]) {
    for (const name of ["open_subagent_platform", "get_panel_context"]) {
      const args = withConversation(
        hints(name),
        { task_id: selected.id },
        host,
      );

      assert.deepEqual(args, { task_id: selected.id });

      assert.deepEqual(
        await resolvePanelContext(f.c, "alice", args),
        taskPanelContext(selected),
      );

      await assert.rejects(
        resolvePanelContext(
          f.c,
          "alice",
          withConversation(
            hints(name),
            {
              task_id: selected.id,
              conversation_id: "explicit-conflict",
            },
            host,
          ),
        ),
        /different conversation/,
      );
    }
  }
});

test("the panel's opening tasks carry their read state", async (t) => {
  const f = await fixture(t);

  const task = f.seed("task_read", await f.repo("repo"), {
    status: "completed",
  });

  f.c.store.event(task, "agent.reply", { text: "Done", turn: 1 });

  // A reload opens the panel from these tasks, before its list read returns.
  const [opened] = panelTasks(f.c, "alice", {});
  assert.equal(opened?.unread, true);
  assert.equal(opened?.read_through, 0);
});

test("the task list leaves out read completed tasks unless asked, keeping included, pinned, blocked and newest ones", async (t) => {
  const f = await fixture(t);
  const a = await f.repo("a");
  const b = await f.repo("b");

  const completed = (id: string, repository: string, day: number) => {
    const task = f.seed(id, repository, {
      status: "completed",
      created_at: `2026-01-0${day}T00:00:00.000Z`,
    });

    f.c.store.event(task, "agent.reply", { text: "Done", turn: 1 });

    return task;
  };

  f.c.store.markRead(completed("read_a", a, 1));
  f.c.store.markRead(completed("read_b", b, 2));
  f.c.store.markRead(completed("pinned", b, 2));
  f.c.pins.setPins("alice", [{ task_id: "pinned", pinned: true }]);
  f.c.store.markRead(completed("included", a, 3));
  completed("unread", a, 4);
  const marked = completed("marked", b, 5);
  f.c.store.markRead(marked);
  f.c.store.markUnread(marked);
  f.seed("running", b, { created_at: "2026-01-06T00:00:00.000Z" });

  // A worker blocked on the user's answer still needs attention.
  const blocked = f.seed("blocked", b, {
    status: "completed",
    turn: 1,
    created_at: "2026-01-07T00:00:00.000Z",
  });

  f.c.store.event(blocked, "agent.reply", {
    text: "Which store?",
    turn: 1,
    wrap_up: {
      recap: "Waiting on the store.",
      ask: "Which store?",
      actions: [{ label: "SQLite" }],
      blocked: true,
    },
  });

  f.c.store.markRead(blocked);
  f.c.store.markRead(completed("newest", a, 8));

  const ids = (mode: "none" | "all") => {
    const list = panelTaskList(f.c, "alice", { include: ["included"] }, mode);

    return { ...list, tasks: list.tasks.map((task) => task.id) };
  };

  assert.deepEqual(ids("none"), {
    tasks: [
      "newest",
      "blocked",
      "running",
      "marked",
      "unread",
      "included",
      "pinned",
    ],
    read_completed: { [a]: 1, [b]: 1 },
  });

  assert.deepEqual(ids("all").tasks, [
    "newest",
    "blocked",
    "running",
    "marked",
    "unread",
    "included",
    "pinned",
    "read_b",
    "read_a",
  ]);
});

test("paged task lists take read completed tasks by cursor, ties included, and search them", async (t) => {
  const f = await fixture(t);
  const a = await f.repo("a");
  f.seed("running", a, { created_at: "2026-01-02T00:00:00.000Z" });

  // Thirty read completed tasks created in the same millisecond, so the order
  // they were made in orders them. The list runs newest first.
  const done = Array.from({ length: 30 }, (_, i) => {
    const id = `done_${String(i).padStart(2, "0")}`;
    const text = id === "done_03" ? "Fix needle://task" : "Review://batch";

    // One page spans both the main checkout and a linked checkout.
    f.seed(id, i % 2 ? a : join(f.dir, "linked"), {
      project: a,
      status: "completed",
      title: text,
      description: text,
    });

    return id;
  }).reverse();

  const read = (paging: ReadCompletedPaging) => {
    const list = panelTaskList(f.c, "alice", {}, "page", paging);

    return { ...list, tasks: list.tasks.map((task) => task.id) };
  };

  const first = read({});
  assert.deepEqual(first.tasks, ["running", ...done.slice(0, 25)]);
  assert.deepEqual(first.read_completed, { [a]: 5 });

  const through = first.read_completed_through;

  // Keys number tasks as they were made: "running" is 1 and done_05 is 7.
  assert.deepEqual(through, {
    [a]: { created_at: "2026-01-01T00:00:00.000Z", key: 7 },
  });

  // A refresh keeps the pages, and the next page adds the rest without repeats.
  assert.deepEqual(read({ through }).tasks, first.tasks);

  assert.deepEqual(read({ through, page: a }), {
    tasks: ["running", ...done],
    read_completed: {},
    read_completed_through: {
      [a]: { created_at: "2026-01-01T00:00:00.000Z", key: 2 },
    },
  });

  // A search finds a task past the first page, and counts what it leaves out.
  const needle = read({ search: "NEEDLE://TASK" });
  assert.deepEqual(needle.tasks, ["running", "done_03"]);
  assert.deepEqual(needle.read_completed, { [a]: 29 });

  const review = read({ search: "review://batch" });
  assert.equal(review.tasks.length, 26);
  assert.deepEqual(review.read_completed, { [a]: 5 });
  assert.deepEqual(review.read_completed_matching, { [a]: 4 });

  f.seed("lost", join(f.dir, "gone"), { project: null, status: "completed" });
  const counts = panelTaskList(f.c, "alice", {}, "none").read_completed;
  assert.deepEqual(counts, { [a]: 30, missing: 1 });
  const history = panelTaskList(f.c, "alice", { project: "missing" }, "page");

  assert.deepEqual(
    history.tasks.map((task) => task.id),
    ["lost"],
  );

  assert.equal(history.read_completed_through?.missing?.key, 32);
});

test("a plain folder needs approval before the panel can use it for subfolders", async (t) => {
  const { c, dir, projects } = await fixture(t);
  const folder = join(dir, "notes");
  const child = join(folder, "deep", "inside");
  await mkdir(child, { recursive: true });

  const context = await resolvePanelContext(c, "alice", {
    conversation_id: "chat",
    host_directory: pathToFileURL(folder).href,
  });

  assert.deepEqual(context.panel_project_candidate, {
    repository: folder,
    git: "none",
    auto_register: false,
  });

  await projects.register(folder);

  assert.deepEqual(
    await resolvePanelContext(c, "alice", {
      host_directory: pathToFileURL(child).href,
    }),
    {
      panel_scope: {
        conversation_id: null,
        repository: folder,
        revision: "HEAD",
      },
    },
  );
});
