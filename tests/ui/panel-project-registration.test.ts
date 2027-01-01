import { expect, type TestContext } from "vitest";

import {
  act,
  assert,
  assertAbsent,
  pasteText,
  screen,
  setup,
  test,
  waitFor,
  within,
} from "./panel-test-support.ts";
import {
  configureProjectRegistration,
  holdProjectPicker,
  type RegistrationOptions,
} from "./project-picker-test-harness.ts";

// The pinned Manage projects… action is always listed, so count only projects.
const projectOptions = () =>
  screen
    .getAllByRole("option")
    .filter((option) => option.textContent !== "Manage projects…");

test("project picker uses accessible options, changes scope by keyboard, and preserves its trigger during refresh", async (t) => {
  const { controller, user } = await setup(t);
  const picker = screen.getByRole("combobox", { name: "Project scope" });
  await user.click(picker);

  const search = await screen.findByRole("combobox", {
    name: "Search project scope",
  });

  await waitFor(() => expect(document.activeElement).toBe(search));
  await user.type(search, "/REPO/A");
  expect(projectOptions()).toHaveLength(1);
  screen.getByRole("option", { name: /^a/ });
  await user.keyboard("{Enter}");

  await waitFor(() =>
    assert.equal(controller.getSnapshot().repository, "/repo/a"),
  );

  await waitFor(() =>
    assert.equal(picker.getAttribute("aria-expanded"), "false"),
  );

  assert.match(picker.textContent ?? "", /a/);
  await act(() => controller.refresh());

  expect(
    screen.getByRole("combobox", { name: "Project scope" }),
    "Polling should retain the picker trigger",
  ).toBe(picker);

  await user.click(picker);

  const reopenedSearch = await screen.findByRole("combobox", {
    name: "Search project scope",
  });

  await waitFor(() => expect(document.activeElement).toBe(reopenedSearch));
  expect((reopenedSearch as HTMLInputElement).value).toBe("");
  await user.type(reopenedSearch, "All projects");
  expect(projectOptions()).toHaveLength(1);
  await user.keyboard("{Enter}");

  await waitFor(() =>
    assert.equal(controller.getSnapshot().repository, undefined),
  );
});

async function openAddProject(t: TestContext, options: RegistrationOptions) {
  const panel = await setup(
    t,
    (transport) => configureProjectRegistration(transport, options),
    { view: "dialogs" },
  );

  act(() => {
    void panel.controller.projects.add();
  });

  return { ...panel, dialog: within(await screen.findByRole("dialog")) };
}

test("browsing a folder fills the project draft without granting access", async (t) => {
  const { transport, user, dialog } = await openAddProject(t, {
    picked: "/repo/picked",
  });

  await user.click(dialog.getByRole("button", { name: "Browse…" }));

  await waitFor(() =>
    assert.equal(
      dialog.getByLabelText<HTMLInputElement>("Folder path").value,
      "/repo/picked",
    ),
  );

  expect(transport.callsFor("app_register_project")).toHaveLength(0);

  await user.click(dialog.getByRole("button", { name: "Cancel" }));
  await waitFor(() => assertAbsent(screen.queryByRole("dialog")));

  expect(transport.callsFor("app_register_project")).toHaveLength(0);
});

test("project registration errors preserve the draft and do not change the selected project", async (t) => {
  const { controller, transport, user, dialog } = await openAddProject(t, {
    registerError: "Registration failed",
  });

  await pasteText(
    user,
    dialog.getByLabelText("Folder path"),
    "/repo/invalid/src",
  );

  await user.click(dialog.getByRole("button", { name: "Add project" }));
  await screen.findByText("Registration failed");

  assert.equal(
    dialog.getByLabelText<HTMLInputElement>("Folder path").value,
    "/repo/invalid/src",
  );

  assert.equal(controller.getSnapshot().repository, undefined);
  assert.equal(transport.projects.length, 1);
});

test("a chat project hint prefills registration without registering it automatically", async (t) => {
  const { controller, transport, user } = await setup(t, (transport) =>
    configureProjectRegistration(transport),
  );

  await act(async () =>
    controller.applyScope({
      panel_scope: { conversation_id: "chat-project" },
      panel_project_candidate: { repository: "/repo/chat-project" },
    }),
  );

  await user.click(screen.getByRole("button", { name: "Allow tasks here" }));
  const dialog = await screen.findByRole("dialog");

  assert.equal(
    within(dialog).getByLabelText<HTMLInputElement>("Folder path").value,
    "/repo/chat-project",
  );

  expect(transport.callsFor("app_register_project")).toHaveLength(0);

  await user.click(within(dialog).getByRole("button", { name: "Add project" }));

  await waitFor(() =>
    assert.equal(controller.getSnapshot().repository, "/repo/chat-project"),
  );
});

test("folder picker failure keeps manual entry available", async (t) => {
  const { transport, user, dialog } = await openAddProject(t, {
    browseError: "Native folder picker unavailable",
  });

  await user.click(dialog.getByRole("button", { name: "Browse…" }));
  await dialog.findByText("Native folder picker unavailable");
  const path = dialog.getByLabelText("Folder path");
  await waitFor(() => expect(document.activeElement).toBe(path));
  await user.paste("/repo/manual-fallback");
  await user.click(dialog.getByRole("button", { name: "Add project" }));

  await waitFor(() =>
    assert.equal(
      transport.callsFor("app_register_project")[0]?.args.repository,
      "/repo/manual-fallback",
    ),
  );
});

test("a delayed native folder selection cannot overwrite a new project dialog after scope changes", async (t) => {
  const { controller, transport, user } = await setup(
    t,
    configureProjectRegistration,
  );

  const finish = holdProjectPicker(transport);

  act(() => {
    void controller.projects.add();
  });

  const firstDialog = await screen.findByRole("dialog");

  await user.click(
    within(firstDialog).getByRole("button", { name: "Browse…" }),
  );

  await act(async () =>
    controller.applyScope({
      panel_scope: { conversation_id: null, repository: "/repo/other" },
    }),
  );

  await waitFor(() => assertAbsent(screen.queryByRole("dialog")));

  act(() => {
    void controller.projects.add();
  });

  const dialog = await screen.findByRole("dialog");

  const path = within(dialog).getByLabelText<HTMLInputElement>("Folder path");

  await pasteText(user, path, "/repo/new-draft");

  await finish("/repo/stale-selection");

  assert.equal(path.value, "/repo/new-draft");

  expect(transport.callsFor("app_register_project")).toHaveLength(0);
});
