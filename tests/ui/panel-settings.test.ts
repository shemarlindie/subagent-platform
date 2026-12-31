import { expect, vi } from "vitest";

import {
  assert,
  pasteText,
  screen,
  serveSettings,
  setupSettings,
  test,
  waitFor,
} from "./panel-test-support.ts";

async function waitForSettingsSaved() {
  await waitFor(() =>
    assert.equal(
      screen
        .getByRole("button", { name: "Save" })
        .getAttribute("aria-disabled"),
      "true",
    ),
  );
}

test("settings edits made during a save remain as unsaved changes", async (t) => {
  const { transport, user } = await setupSettings(t, serveSettings);

  const update = Promise.withResolvers<void>();
  t.onTestFinished(() => update.resolve());

  transport.handlers.update_settings = async () => {
    await update.promise;

    return { values: {} };
  };

  await screen.findByRole("heading", { name: "Settings" });
  await user.click(screen.getByRole("tab", { name: "Claude" }));
  await user.click(screen.getByRole("switch", { name: "Allow subagents" }));
  await user.click(screen.getByRole("button", { name: "Save 1 change" }));
  await screen.findByRole("button", { name: "Working…" });

  await user.click(screen.getByRole("switch", { name: "Use MCP servers" }));
  update.resolve();

  await screen.findByRole("button", { name: "Save 1 change" });

  expect(
    screen
      .getByRole("switch", { name: "Use MCP servers" })
      .getAttribute("aria-checked"),
  ).toBe("false");

  assert.deepEqual(transport.callsFor("update_settings")[0]?.args, {
    set: { providers: { claude: { subagents: false } } },
  });
});

test("settings reveals an invalid budget in another section and saves typed models", async (t) => {
  const { transport, user } = await setupSettings(t, serveSettings);

  await screen.findByRole("heading", { name: "Settings" });

  // An off limit keeps its amount visible but prevents edits.
  const amount = screen.getByRole("spinbutton", { name: "Cost limit (USD)" });
  assert.equal((amount as HTMLInputElement).disabled, true);
  const savedAmount = (amount as HTMLInputElement).value;

  assert.equal(
    screen.getByRole("button", { name: "Save" }).getAttribute("aria-disabled"),
    "true",
  );

  expect(transport.callsFor("update_settings")).toHaveLength(0);

  await user.click(screen.getByRole("switch", { name: "Cost limit" }));
  assert.equal((amount as HTMLInputElement).disabled, false);
  assert.equal((amount as HTMLInputElement).value, savedAmount);

  await user.clear(amount);

  const taskTab = screen.getByRole("tab", { name: /^Task defaults/ });
  await user.click(screen.getByRole("tab", { name: /^Worker profiles/ }));
  assert.equal(taskTab.getAttribute("aria-selected"), "false");

  // A model without discovered choices is typed. Its tag doesn't count
  // toward the ID's length limit.
  const typed = `codex:${"x".repeat(200)}`;

  await pasteText(
    user,
    screen.getByRole("textbox", { name: "Researcher model" }),
    typed,
  );

  // An invalid field switches to its section and receives focus.
  await user.click(screen.getByRole("button", { name: "Save 2 changes" }));
  assert.equal(taskTab.getAttribute("aria-selected"), "true");

  await waitFor(() => expect(document.activeElement).toBe(amount));

  expect(transport.callsFor("update_settings")).toHaveLength(0);

  await pasteText(user, amount, "8");
  await user.click(screen.getByRole("button", { name: "Save 2 changes" }));
  await waitForSettingsSaved();

  assert.deepEqual(transport.callsFor("update_settings")[0]?.args, {
    set: {
      task: { budget: { max_cost_usd: { enabled: true, amount: 8 } } },
      models: { profiles: { researcher: { model: typed } } },
    },
  });
});

test("settings explains invalid disabled budgets and lets the user restore editing", async (t) => {
  const { transport, user } = await setupSettings(t, (transport) =>
    serveSettings(transport, { "task.budget.max_cost_usd.enabled": true }),
  );

  await screen.findByRole("heading", { name: "Settings" });

  const amount = screen.getByRole("spinbutton", { name: "Cost limit (USD)" });
  const toggle = screen.getByRole("switch", { name: "Cost limit" });

  await user.clear(amount);
  await pasteText(user, amount, "0.001");
  await user.click(toggle);
  await user.click(screen.getByRole("button", { name: "Save 1 change" }));
  await screen.findByText("Enter an amount of at least 0.01 USD.");
  assert.equal(amount.getAttribute("aria-invalid"), "true");
  await waitFor(() => expect(document.activeElement).toBe(toggle));

  expect(transport.callsFor("update_settings")).toHaveLength(0);

  await user.click(toggle);
  await user.clear(amount);
  await pasteText(user, amount, "8");
  await user.click(toggle);
  await user.click(screen.getByRole("button", { name: "Save 1 change" }));
  await waitForSettingsSaved();

  assert.deepEqual(transport.callsFor("update_settings")[0]?.args, {
    set: {
      task: { budget: { max_cost_usd: { enabled: false, amount: 8 } } },
    },
  });
});

test("settings resets preserve another section's draft and saved override", async (t) => {
  const { user } = await setupSettings(t, (transport) =>
    serveSettings(transport, {
      "task.worktree_branch_prefix": "team/",
      "task.budget.max_cost_usd.enabled": true,
      "models.providers.claude.model": "saved-model",
      "models.providers.claude.reasoning_effort": "high",
    }),
  );

  await screen.findByRole("heading", { name: "Settings" });

  const prefix = screen.getByRole("textbox", {
    name: "Worktree branch prefix",
  });

  // Resetting Task must preserve another section's saved override and draft.
  await user.click(screen.getByRole("tab", { name: "Model defaults" }));
  const model = screen.getByRole("textbox", { name: "Claude model" });
  await user.clear(model);
  await pasteText(user, model, "draft-model");

  await user.click(screen.getByRole("tab", { name: "Task defaults" }));
  await user.click(screen.getByRole("button", { name: "Reset to defaults" }));

  assert.equal((prefix as HTMLInputElement).value, "agent/");

  assert.equal(
    screen
      .getByRole("switch", { name: "Cost limit" })
      .getAttribute("aria-checked"),
    "false",
  );

  assert.equal(screen.queryAllByRole("button", { name: /^Reset/ }).length, 0);

  await user.click(screen.getByRole("tab", { name: /^Model defaults/ }));
  assert.equal((model as HTMLInputElement).value, "draft-model");
  assert.equal(screen.getAllByRole("button", { name: /^Reset/ }).length, 1);

  assert.equal(
    screen.getByRole("combobox", { name: "Claude reasoning" }).textContent,
    "high",
  );
});

test("narrow settings show a group as one tab that reopens its last section", async (t) => {
  // Narrow panels lay the section tabs out horizontally.
  vi.stubGlobal("matchMedia", () => ({
    matches: true,
    addEventListener() {},
    removeEventListener() {},
  }));

  t.onTestFinished(() => {
    vi.unstubAllGlobals();
  });

  const { user } = await setupSettings(t, serveSettings);

  await screen.findByRole("heading", { name: "Settings" });
  expect(screen.queryByRole("tab", { name: "Claude" })).toBeNull();

  await user.click(screen.getByRole("tab", { name: "Providers" }));
  screen.getByRole("heading", { name: "Claude" });

  await user.click(screen.getByRole("button", { name: "Codex" }));
  screen.getByRole("heading", { name: "Codex" });

  await user.click(screen.getByRole("tab", { name: "Task defaults" }));
  await user.click(screen.getByRole("tab", { name: "Providers" }));
  screen.getByRole("heading", { name: "Codex" });
});

test("the service saves an export only when the host or browser can't, and never after a refusal", async (t) => {
  const { transport, user } = await setupSettings(t, (transport) => {
    serveSettings(transport);
    transport.handlers.app_export_settings = () => ({ document: "{}" });

    transport.handlers.app_save_settings_file = () => ({
      path: "/home/person/settings.json",
    });
  });

  const serviceSaves = () => transport.callsFor("app_save_settings_file");

  await user.click(
    await screen.findByRole("tab", { name: "Import and export" }),
  );

  const exportFile = screen.getByRole("button", { name: "Export file" });

  // Without a host or browser save, the service saves and reports where.
  await user.click(exportFile);
  await screen.findByText("/home/person/settings.json");
  assert.equal(serviceSaves().length, 1);

  // A host that declines has no download, and the service must not save instead.
  transport.saveFile = async () => "declined";

  await user.click(exportFile);
  await screen.findByText(/didn't save the file\. Use Copy JSON instead\./);
  assert.equal(serviceSaves().length, 1);
});
