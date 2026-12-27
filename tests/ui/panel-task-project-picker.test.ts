// @vitest-environment jsdom
import { expect } from "vitest";

import {
  act,
  assert,
  configureProjectRegistration,
  enterTask,
  openAdvancedTask,
  pasteText,
  screen,
  selectedProjectPath,
  setup,
  setupDelegate,
  startedTask,
  test,
  waitFor,
  within,
} from "./panel-test-support.ts";
import { holdProjectPicker } from "./project-picker-test-harness.ts";

test("parent approval allows paths but keeps names as search terms", async (t) => {
  const path = "/approved/mobile app ";

  const { transport, user } = await setupDelegate(t, (transport) => {
    transport.projects.push(
      { repository: "/approved", kind: "parent" },
      {
        repository: path + "web",
        kind: "repository",
        name: "Mobile portal",
      },
    );
  });

  const project = await screen.findByRole("combobox", { name: "Project" });
  await user.click(project);

  const search = await screen.findByRole("combobox", {
    name: "Search project",
  });

  await pasteText(user, search, "Mobile portal");

  expect(screen.getByRole("option").textContent).toContain(path + "web");

  // Enter must choose the exact path over the similarly named saved project.
  await user.clear(search);
  await user.paste(path);
  await user.keyboard("{Enter}");
  await enterTask(user, "Review mobile");
  await user.click(screen.getByRole("button", { name: "Start task" }));

  expect((await startedTask(transport)).args.repository).toBe(path);
});

test("browsing a project inside delegation preserves the draft and starts only after Start task", async (t) => {
  const { controller, transport, user } = await setup(t, (transport) => {
    for (const worker of transport.workers) {
      worker.capabilities.cost_budget = true;
    }

    configureProjectRegistration(transport, {
      picked: "/repo/alias",
      canonicalRepository: "/repo/canonical",
    });
  });

  await openAdvancedTask(user);
  const dialog = await screen.findByRole("dialog");
  await enterTask(user, "Review this new project with my draft intact");
  await pasteText(user, screen.getByLabelText("Model"), "fixture:draft-model");
  await user.click(screen.getByRole("switch", { name: "Cost limit" }));
  const cost = screen.getByLabelText<HTMLInputElement>("Cost limit (USD)");
  await user.clear(cost);
  await pasteText(user, cost, "12.5");
  const scope = controller.getSnapshot().repository;
  await user.click(within(dialog).getByRole("button", { name: "Browse…" }));

  await waitFor(() =>
    assert.match(
      within(dialog).getByRole("combobox", { name: "Project" }).textContent ??
        "",
      /canonical/,
    ),
  );

  assert.equal(controller.getSnapshot().repository, scope);

  assert.equal(
    within(dialog).getByLabelText<HTMLTextAreaElement>("Description").value,
    "Review this new project with my draft intact",
  );

  assert.equal(cost.value, "12.5");

  assert.equal(
    within(dialog).getByLabelText<HTMLInputElement>("Model").value,
    "fixture:draft-model",
  );

  within(dialog).getByText(/Runs on Fixture/);

  assert.equal(
    transport.calls.filter((call) => call.name === "start_task").length,
    0,
  );

  assert.deepEqual(
    transport.calls.find((call) => call.name === "app_register_project")?.args,
    { repository: "/repo/alias" },
  );

  await user.click(within(dialog).getByRole("button", { name: "Start task" }));

  const started = await startedTask(transport);

  assert.equal(started.args.repository, "/repo/canonical");

  assert.equal(
    started.args.description,
    "Review this new project with my draft intact",
  );

  assert.equal(started.args.provider, "fixture");

  assert.deepEqual(started.args.budget, { max_cost_usd: 12.5 });
});

test("task project registration failure preserves the selected project and draft", async (t) => {
  const { transport, user } = await setupDelegate(t, (transport) =>
    configureProjectRegistration(transport, {
      picked: "/repo/new/src",
      registerError: "Use repository root",
    }),
  );

  const dialog = await screen.findByRole("dialog");
  await enterTask(user, "Keep this description after registration failure");
  await user.click(within(dialog).getByRole("button", { name: "Browse…" }));
  await within(dialog).findByText("Use repository root");

  assert.equal(selectedProjectPath(), "/repo/a");

  assert.equal(
    within(dialog).getByLabelText<HTMLTextAreaElement>("Description").value,
    "Keep this description after registration failure",
  );

  assert.equal(
    transport.calls.filter((call) => call.name === "start_task").length,
    0,
  );
});

test("cancelling the task project picker preserves selection and task draft without registering", async (t) => {
  const { transport, user } = await setupDelegate(
    t,
    configureProjectRegistration,
  );

  const dialog = await screen.findByRole("dialog");
  await enterTask(user, "Preserve task while browsing");
  await user.click(within(dialog).getByRole("button", { name: "Browse…" }));

  await waitFor(() =>
    assert.equal(
      within(dialog)
        .getByRole("button", {
          name: "Browse…",
        })
        .getAttribute("aria-disabled"),
      "false",
    ),
  );

  assert.equal(selectedProjectPath(), "/repo/a");

  assert.equal(
    within(dialog).getByLabelText<HTMLTextAreaElement>("Description").value,
    "Preserve task while browsing",
  );

  assert.deepEqual(
    transport.calls.filter(
      ({ name }) => name === "app_register_project" || name === "start_task",
    ),
    [],
  );
});

test("pending task project browsing disables Start and ignores selection after scope changes", async (t) => {
  const { controller, transport, user } = await setup(
    t,
    configureProjectRegistration,
  );

  const finish = holdProjectPicker(transport);

  await openAdvancedTask(user);
  const dialog = await screen.findByRole("dialog");
  await enterTask(user, "A pending folder selection");

  const start = within(dialog).getByRole("button", {
    name: "Start task",
  });

  await user.click(within(dialog).getByRole("button", { name: "Browse…" }));
  assert.equal(start.getAttribute("aria-disabled"), "true");

  await act(async () =>
    controller.applyScope({ panel_scope: { conversation_id: "new-chat" } }),
  );

  await finish("/repo/stale-selection");

  assert.deepEqual(
    transport.calls.filter(
      ({ name }) => name === "app_register_project" || name === "start_task",
    ),
    [],
  );
});
