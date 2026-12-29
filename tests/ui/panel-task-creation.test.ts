// @vitest-environment jsdom
import { expect, type TestContext } from "vitest";

import { mergeSettings } from "../../src/core/shared/settings/settings-schema.ts";
import {
  act,
  assert,
  assertAbsent,
  configureModelDefaults,
  enterTask,
  openAdvancedTask,
  pasteText,
  screen,
  selectedProjectPath,
  selectOption,
  setup,
  setupDelegate,
  startedTask,
  task,
  test,
  waitFor,
} from "./panel-test-support.ts";

test("delegation submits the full request without a title and search matches description", async (t) => {
  const { controller, transport, user } = await setup(t, (transport) => {
    const [current] = transport.tasks;

    assert.ok(current);
    current.description = "Inspect the unique zebra boundary.";

    transport.tasks.push({
      ...task("two"),
      title: "Other task",
      description: "Unrelated instructions",
    });
  });

  await pasteText(
    user,
    screen.getByRole("searchbox", { name: "Search tasks" }),
    "ZEBRA",
  );

  assert.equal(
    document.querySelector(".row-title")?.textContent,
    "Review authentication",
  );

  assertAbsent(screen.queryByRole("button", { name: /^Other task/ }));
  await act(async () => controller.setSearch(""));
  await openAdvancedTask(user);
  assertAbsent(screen.queryByLabelText("Task title"));

  const request =
    "Review authentication.\nInclude all edge cases and report the evidence.";

  await enterTask(user, request);
  await user.click(screen.getByRole("button", { name: "Start task" }));

  const submitted = (await startedTask(transport)).args;

  assert.ok(!("title" in submitted));
  assert.ok(!("workspace_strategy" in submitted));
  assert.equal(submitted.description, request);
  assert.ok(!("task" in submitted));
});

test("the task form rejects cost budgets for unsupported workers", async (t) => {
  const { transport, user } = await setupDelegate(t);
  await screen.findByRole("dialog");

  assert.equal(selectedProjectPath(), "/repo/a");

  await enterTask(user, "Investigate failing tests");

  await pasteText(
    user,
    screen.getByLabelText("Model"),
    "fixture:selected-model",
  );

  await selectOption(user, "Reasoning", "high");
  await user.click(screen.getByRole("switch", { name: "Cost limit" }));
  await user.click(screen.getByRole("button", { name: "Start task" }));

  await screen.findByText("Turn off the cost limit to use this worker.", {
    selector: '[role="alert"]',
  });

  assert.equal(
    transport.calls.filter((call) => call.name === "start_task").length,
    0,
  );

  await user.click(screen.getByRole("switch", { name: "Cost limit" }));
  await user.click(screen.getByRole("button", { name: "Start task" }));

  const call = await startedTask(transport);

  assert.deepEqual(call.args.budget, { max_cost_usd: null });

  assert.equal(call.args.conversation_id, null);
  assert.equal(call.args.provider, "fixture");
  assert.equal(call.args.model, "selected-model");
  assert.equal(call.args.reasoning_effort, "high");
});

test("a thread's Advanced task notes and starts the task in that conversation", async (t) => {
  const { transport, user } = await setup(t, undefined, {
    conversation: "chat-1",
  });

  await openAdvancedTask(user);

  await screen.findByRole("dialog", {
    description: "This task will be linked to this conversation.",
  });

  await enterTask(user, "Investigate failing tests");
  await user.click(screen.getByRole("button", { name: "Start task" }));

  assert.equal((await startedTask(transport)).args.conversation_id, "chat-1");
});

test("a task needs a positive amount when the cost limit is enabled", async (t) => {
  const { transport, user } = await setupDelegate(t);
  await screen.findByRole("dialog");
  await enterTask(user, "Budget validation");

  await waitFor(() =>
    assert.equal(
      screen
        .getByRole("button", { name: "Start task" })
        .getAttribute("aria-disabled"),
      "false",
    ),
  );

  await user.click(screen.getByRole("switch", { name: "Cost limit" }));
  const cost = screen.getByLabelText("Cost limit (USD)");
  await user.clear(cost);
  await pasteText(user, cost, "0");
  await user.click(screen.getByRole("button", { name: "Start task" }));
  await screen.findByText("Enter a cost limit greater than zero.");

  assert.equal(
    transport.calls.filter((call) => call.name === "start_task").length,
    0,
  );

  await user.clear(cost);
  await pasteText(user, cost, "0.01");
  await user.click(screen.getByRole("button", { name: "Start task" }));

  assert.deepEqual((await startedTask(transport)).args.budget, {
    max_cost_usd: 0.01,
  });
});

test("switching back to Project folder submits that choice with HEAD", async (t) => {
  const { transport, user } = await setupDelegate(t);
  await screen.findByRole("dialog");
  assertAbsent(screen.queryByLabelText("Revision"));

  assert.equal(
    screen.getByRole("combobox", { name: "Workspace" }).textContent,
    "Project folder (default)",
  );

  await selectOption(user, "Workspace", "Isolated worktree");
  const field = screen.getByLabelText<HTMLInputElement>("Revision");
  await user.clear(field);
  await pasteText(user, field, "feature-branch");
  await enterTask(user, "Review my uncommitted edits");

  await selectOption(user, "Workspace", /^Project folder \(default\)/);

  await waitFor(() => assertAbsent(screen.queryByLabelText("Revision")));
  await user.click(screen.getByRole("button", { name: "Start task" }));

  const call = await startedTask(transport);

  assert.equal(call.args.workspace_strategy, "current_repo");
  assert.equal(call.args.revision, "HEAD");
  assert.equal(call.args.repository, "/repo/a");
});

test("switching profiles resets permissions and preserves subsequent overrides", async (t) => {
  const { user, transport } = await setupDelegate(t, (transport) => {
    for (const worker of transport.workers) worker.profiles.push("implementer");
  });

  await screen.findByRole("dialog");

  await selectOption(user, "Profile", "Reviewer");

  assert.equal(
    screen.getByRole("combobox", { name: "Permission mode" }).textContent,
    "Plan — read only",
  );

  // Switching profiles resets the mode: a write profile takes the saved one.
  await selectOption(user, "Profile", "Implementer");

  assert.equal(
    screen.getByRole("combobox", { name: "Permission mode" }).textContent,
    "Auto — Claude Code decides",
  );

  await selectOption(user, "Profile", "Reviewer");
  await selectOption(user, "Permission mode", "Accept edits");
  await selectOption(user, "Approval decision maker", "Parent agent");
  await user.click(screen.getByRole("switch", { name: "Bash sandbox" }));
  await enterTask(user, "Review authentication with parent approvals");
  await user.click(screen.getByRole("button", { name: "Start task" }));

  const { args } = await startedTask(transport);

  expect(args.provider_options).toMatchObject({
    claude: {
      approval_decider: "parent_agent",
      permission_mode: "acceptEdits",
      sandbox: true,
    },
  });
});

test("Git updates preserve the default worktree and edited revision", async (t) => {
  const { controller, transport, user } = await setupDelegate(
    t,
    (transport) => {
      transport.projects = [
        { repository: "/repo/a", kind: "repository", git: "no_commits" },
      ];

      configureModelDefaults(transport, {
        "task.workspace_strategy": "worktree",
      });
    },
  );

  const note = await screen.findByText(/An isolated worktree requires/);
  assert.equal(note.closest(".notice")?.getAttribute("data-tone"), "warning");
  const field = screen.getByLabelText<HTMLInputElement>("Revision");
  await user.clear(field);
  await pasteText(user, field, "topic");
  await enterTask(user, "Review topic");

  for (const git of ["ready", "no_commits"] as const) {
    transport.projects = [{ repository: "/repo/a", kind: "repository", git }];
    await act(() => controller.refresh());
    assert.equal(field.value, "topic");

    assert.equal(
      screen.getByRole("combobox", { name: "Workspace" }).textContent,
      "Isolated worktree (default)",
    );
  }

  screen.getByText(/An isolated worktree requires/);
  await user.click(screen.getByRole("button", { name: "Start task" }));

  const { args } = await startedTask(transport);
  assert.ok(!("workspace_strategy" in args));
  assert.equal(args.revision, "topic");
});

async function linkedDraft(t: TestContext) {
  const { controller, transport, user } = await setup(
    t,
    (transport) => {
      transport.projects.push(
        { repository: "/repo/b", kind: "repository" },
        {
          repository: "/repo/linked",
          project: "/repo/b",
          kind: "repository",
          git: "no_commits",
        },
      );

      transport.tasks.push({
        ...task("linked", "/repo/linked"),
        project: "/repo/b",
      });

      for (const worker of transport.workers) {
        worker.profiles.push("implementer");
      }

      const codex = {
        provider: "codex",
        profiles: ["implementer", "reviewer"],
        capabilities: { cost_budget: false },
        models: [{ value: "gpt-x", displayName: "GPT X", description: "" }],
      };

      transport.workers.push(codex);

      transport.settings = mergeSettings(transport.settings, {
        task: {
          worker_profile: "implementer",
          budget: { max_cost_usd: { enabled: true, amount: 5 } },
        },
        approvals: { decider: "parent_agent" },
        providers: {
          claude: { permission_mode: "bypassPermissions", sandbox: true },
        },
      });
    },
    { conversation: "chat", start: false },
  );

  await act(async () => {
    controller.applyScope(
      {
        panel_scope: {
          conversation_id: "chat",
          repository: "/repo/linked",
          project: "/repo/b",
          revision: "topic",
        },
      },
      false,
    );

    await controller.start();
  });

  await user.click(screen.getByRole("button", { name: "New task" }));

  const message = await screen.findByRole("textbox", { name: "Task message" });
  await pasteText(user, message, "Check this checkout");

  return { controller, transport, user, message };
}

test.for(["reopen", "reload"] as const)(
  "New task keeps edits and applies current defaults on %s",
  async (action, t) => {
    const { controller, transport, user, message } = await linkedDraft(t);

    transport.settings = mergeSettings(transport.settings, {
      task: {
        worker_profile: "reviewer",
        workspace_strategy: "worktree",
        budget: { max_cost_usd: { amount: 1 } },
      },
      approvals: { decider: "user" },
      providers: { claude: { permission_mode: "acceptEdits", sandbox: false } },
    });

    if (action === "reopen") {
      await act(() => controller.selection.select("linked"));
      await user.click(screen.getByRole("button", { name: "New task" }));
    } else {
      // Clearing the message can mark auto-filled fields dirty too.
      await user.clear(message);
      await pasteText(user, message, "Check this checkout");
      await act(async () => controller.newTasks.reloadDefaults());
    }

    await screen.findByText(/An isolated worktree requires/);
    await selectOption(user, "Project scope", /\/repo\/a$/);
    await user.click(screen.getByRole("textbox", { name: "Task message" }));
    await user.keyboard("{Enter}");
    const { args } = await startedTask(transport);
    assert.ok(!("workspace_strategy" in args));

    expect(args).toMatchObject({
      conversation_id: "chat",
      repository: "/repo/linked",
      revision: "topic",
      description: "Check this checkout",
      worker_profile: "reviewer",
      budget: { max_cost_usd: 1 },
      provider_options: {
        claude: {
          permission_mode: "plan",
          approval_decider: "user",
          sandbox: false,
        },
      },
    });
  },
);

test("More options keeps the chosen checkout and model while applying current defaults", async (t) => {
  const { transport, user } = await linkedDraft(t);

  await user.click(screen.getByRole("combobox", { name: /^Project:/ }));
  await user.click(await screen.findByRole("option", { name: /\/repo\/b$/ }));
  await user.click(screen.getByRole("button", { name: /^Edit / }));
  await user.click(screen.getByRole("combobox", { name: /^Model:/ }));
  await user.click(await screen.findByRole("option", { name: /GPT X/ }));
  await screen.findByRole("combobox", { name: "Permission mode: Ask" });

  transport.settings = mergeSettings(transport.settings, {
    task: {
      worker_profile: "reviewer",
      workspace_strategy: "worktree",
      budget: { max_cost_usd: { enabled: false } },
    },
  });

  await user.click(screen.getByRole("button", { name: "More options…" }));
  await user.click(await screen.findByRole("button", { name: "Start task" }));

  const { args } = await startedTask(transport);

  expect(args).toMatchObject({
    repository: "/repo/b",
    revision: "HEAD",
    worker_profile: "reviewer",
    provider: "codex",
    model: "gpt-x",
    provider_options: { codex: { permission_profile: "read-only" } },
  });
});
