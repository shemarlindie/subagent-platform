import { expect } from "vitest";

import { mergeSettings } from "../../src/core/shared/settings/settings-schema.ts";
import {
  defaults,
  deferred,
} from "../../src/panel/app/state/controller-test-harness.ts";
import {
  act,
  assert,
  enterTask,
  openAdvancedTask,
  pasteText,
  screen,
  selectOption,
  setup,
  setupDelegate,
  startedTask,
  task,
  test,
  waitFor,
  within,
} from "./panel-test-support.ts";

test("thread composers default to collapsed and honor explicit or new-task expansion", async (t) => {
  const { controller, transport, user } = await setup(
    t,
    (transport) => {
      transport.tasks.push(task("two"));
    },
    { conversation: "chat-1" },
  );

  expect(screen.queryByRole("textbox", { name: "Message" })).toBeNull();
  await user.click(screen.getByRole("button", { name: "Show composer" }));

  await act(() => controller.selection.select("two"));
  await act(() => controller.selection.select("one"));
  screen.getByRole("textbox", { name: "Message" });

  await user.click(screen.getByRole("button", { name: "New task" }));

  const message = await screen.findByRole("textbox", { name: "Task message" });
  await pasteText(user, message, "Start a new task");
  transport.tasks.unshift({ ...task("created"), conversation_id: "chat-1" });

  await user.keyboard("{Enter}");
  await screen.findByRole("textbox", { name: "Message" });
});

test("dialog focuses task, preserves the draft and field node during refresh, and restores trigger focus", async (t) => {
  const { controller, transport, user } = await setup(t);

  const trigger = screen.getByRole("button", {
    name: "More ways to start a task",
  });

  await openAdvancedTask(user);
  const field = await screen.findByLabelText("Description");

  await waitFor(() =>
    expect(
      document.activeElement,
      "Task field should receive dialog focus",
    ).toBe(field),
  );

  await pasteText(user, field, "Keep this draft");

  transport.projects = [
    ...transport.projects,
    { repository: "/repo/b", kind: "repository" },
  ];

  await act(() => controller.refresh());

  expect(
    screen.getByLabelText("Description"),
    "Polling should retain the task field",
  ).toBe(field);

  assert.equal((field as HTMLTextAreaElement).value, "Keep this draft");

  assert.ok(
    controller
      .getSnapshot()
      .projects.some((project) => project.repository === "/repo/b"),
  );

  assert.equal(
    screen
      .getByRole("switch", { name: "Cost limit" })
      .getAttribute("aria-checked"),
    "false",
  );

  assert.equal(
    screen.getByLabelText<HTMLInputElement>("Cost limit (USD)").value,
    "5",
  );

  await user.click(screen.getByRole("button", { name: "Cancel" }));
  await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());

  await waitFor(() =>
    expect(document.activeElement, "Dialog should restore trigger focus").toBe(
      trigger,
    ),
  );
});

test("changing projects resets the revision while retaining the task draft", async (t) => {
  const { user } = await setupDelegate(t, (transport) => {
    transport.projects.push({ repository: "/repo/b", kind: "repository" });
  });

  await screen.findByRole("dialog");
  await selectOption(user, "Project", /repo\/a$/);
  await enterTask(user, "Persistent task");
  await selectOption(user, "Workspace", "Isolated worktree");
  await user.clear(screen.getByLabelText("Revision"));
  await pasteText(user, screen.getByLabelText("Revision"), "edited-branch");
  await selectOption(user, "Project", /repo\/b$/);

  assert.equal(
    screen.getByLabelText<HTMLInputElement>("Revision").value,
    "HEAD",
  );

  assert.equal(
    screen.getByLabelText<HTMLTextAreaElement>("Description").value,
    "Persistent task",
  );
});

test("delegation selects support keyboard choice and Escape preserves the draft dialog", async (t) => {
  const { user, transport } = await setupDelegate(t, (transport) => {
    transport.workers = transport.workers.map((worker) => ({
      ...worker,
      profiles: ["reviewer", "researcher"],
    }));
  });

  const dialog = await screen.findByRole("dialog");
  await enterTask(user, "Keyboard profile selection");
  const profile = screen.getByRole("combobox", { name: "Profile" });
  await user.click(profile);

  await waitFor(() =>
    expect(document.activeElement).toBe(
      screen.getByRole("option", { name: "Reviewer" }),
    ),
  );

  await user.keyboard("{End}");

  await waitFor(() =>
    expect(document.activeElement).toBe(
      screen.getByRole("option", { name: "Researcher" }),
    ),
  );

  await user.keyboard("{Enter}");

  await waitFor(() =>
    assert.equal(profile.getAttribute("aria-expanded"), "false"),
  );

  assert.match(profile.textContent ?? "", /Researcher/);
  await user.click(profile);

  await waitFor(() =>
    expect(document.activeElement).toBe(
      screen.getByRole("option", { name: "Researcher" }),
    ),
  );

  await user.keyboard("{Escape}");

  await waitFor(() =>
    assert.equal(profile.getAttribute("aria-expanded"), "false"),
  );

  expect(screen.getByRole("dialog")).toBe(dialog);

  assert.equal(
    screen.getByLabelText<HTMLTextAreaElement>("Description").value,
    "Keyboard profile selection",
  );

  await user.click(screen.getByRole("button", { name: "Start task" }));

  await waitFor(() =>
    assert.equal(
      transport.callsFor("start_task")[0]?.args.worker_profile,
      "researcher",
    ),
  );
});

for (const input of ["mouse", "keyboard"] as const) {
  test(`the Panel actions New task item leaves typing focus in the composer when opened with ${input}`, async (t) => {
    const { user } = await setup(t, undefined, { wide: false });
    const trigger = screen.getByRole("button", { name: "Panel actions" });

    if (input === "mouse") {
      await user.click(trigger);

      await user.click(
        await screen.findByRole("menuitem", { name: "New task" }),
      );
    } else {
      await act(async () => trigger.focus());
      await user.keyboard("{Enter}");
      const menu = await screen.findByRole("menu");

      await waitFor(() =>
        expect(document.activeElement).toBe(
          within(menu).getByRole("menuitem", { name: "New task" }),
        ),
      );

      await user.keyboard("{Enter}");
    }

    const message = await screen.findByRole<HTMLTextAreaElement>("textbox", {
      name: "Task message",
    });

    await waitFor(() => expect(screen.queryByRole("menu")).toBeNull());
    await waitFor(() => expect(document.activeElement).toBe(message));
    await user.keyboard("Continue typing in the new task");
    expect(message.value).toBe("Continue typing in the new task");
  });
}

test("Advanced task keeps edits across late settings and Git updates", async (t) => {
  const settings = deferred<{ values: typeof defaults }>();

  const { controller, transport, user } = await setup(t, (transport) => {
    transport.handlers.get_settings = () => settings.promise;

    transport.handlers.get_panel_context = () => ({
      panel_scope: {
        conversation_id: "chat",
        repository: "/repo/b",
        revision: "feature",
      },
    });

    transport.projects = [
      { repository: "/repo/a", kind: "repository", git: "no_commits" },
      { repository: "/repo/b", kind: "repository" },
    ];
  });

  await user.click(screen.getByRole("button", { name: "New task" }));

  await pasteText(
    user,
    await screen.findByRole("textbox", { name: "Task message" }),
    "Review",
  );

  await user.click(screen.getByRole("button", { name: "More options…" }));
  const dialog = within(await screen.findByRole("dialog"));
  const start = dialog.getByRole("button", { name: "Start task" });
  expect(start.getAttribute("aria-disabled")).toBe("true");
  await pasteText(user, dialog.getByLabelText("Description"), " topic");
  await selectOption(user, "Project", /repo\/a/);
  const draft = controller.dialogs.draft("delegate");
  expect(draft?.description).toBe("Review topic");
  expect(draft?.revision).toBe("HEAD");
  expect(draft).not.toHaveProperty("profile");

  await act(async () =>
    settings.resolve({
      values: mergeSettings(defaults, {
        task: { workspace_strategy: "worktree" },
        providers: {
          claude: { permission_mode: "acceptEdits", sandbox: true },
        },
        models: { providers: { claude: { reasoning_effort: "high" } } },
      }),
    }),
  );

  expect(dialog.getByRole("combobox", { name: "Reasoning" }).textContent).toBe(
    "Default (high)",
  );

  const revision = dialog.getByLabelText<HTMLInputElement>("Revision");
  expect(revision.value).toBe("HEAD");
  await user.clear(revision);
  await pasteText(user, revision, "topic");

  const sandbox = dialog.getByRole("switch", {
    name: "Bash sandbox",
    checked: true,
  });

  await user.click(sandbox);

  for (const git of ["ready", "no_commits"] as const) {
    transport.projects[0] = { repository: "/repo/a", kind: "repository", git };
    await act(() => controller.refresh());

    expect(dialog.getByLabelText<HTMLInputElement>("Revision").value).toBe(
      "topic",
    );
  }

  const warning = dialog.getByText(/An isolated worktree requires/);
  expect(warning.closest(".notice")?.getAttribute("data-tone")).toBe("warning");
  await user.click(start);

  const { args } = await startedTask(transport);
  expect(args).not.toHaveProperty("workspace_strategy");
  expect(args).not.toHaveProperty("reasoning_effort");

  expect(args).toMatchObject({
    description: "Review topic",
    repository: "/repo/a",
    revision: "topic",
    provider: "claude",
    worker_profile: "reviewer",
    provider_options: {
      claude: {
        permission_mode: "plan",
        approval_decider: "user",
        sandbox: false,
      },
    },
  });
});

test("Advanced task restores a permission choice made before projects loaded", async (t) => {
  const { controller, transport, user } = await setup(
    t,
    (transport) => {
      transport.handlers.list_projects = () =>
        Promise.reject(new Error("Unavailable"));
    },
    { start: false, scoped: true, view: "delegate" },
  );

  await selectOption(user, "Permission mode", "Accept edits");
  const draft = controller.dialogs.draft("delegate");
  act(() => controller.dismiss());
  await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());
  delete transport.handlers.list_projects;

  await act(() => controller.start());
  await act(() => controller.delegate(draft));

  expect(
    screen.getByRole("combobox", { name: "Permission mode" }).textContent,
  ).toContain("Accept edits");
});
