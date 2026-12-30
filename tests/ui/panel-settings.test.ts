import { expect, vi } from "vitest";

import { previewCodexWorker } from "../../dev/panel/scenarios/about.ts";
import { settingsSections } from "../../src/core/shared/settings/settings-document.ts";
import {
  act,
  assert,
  budgetRow,
  pasteText,
  screen,
  serveSettings,
  setupSettings,
  test,
  waitFor,
} from "./panel-test-support.ts";

const taskSection = {
  id: "task",
  title: "Task",
  rows: [
    {
      kind: "switch" as const,
      path: "providers.claude.subagents",
      label: "Allow subagents",
    },
    budgetRow,
  ],
};

function modelSection(path: string, label: string) {
  return {
    id: "models",
    title: "Models",
    rows: [
      {
        kind: "models" as const,
        scopes: [
          {
            id: path.split(".").at(-1) ?? path,
            label,
            model: { path: `${path}.model`, label: `${label} model` },
            effort: {
              path: `${path}.reasoning_effort`,
              label: `${label} effort`,
              options: [
                { value: "default", label: "Inherit" },
                { value: "high", label: "high" },
              ],
              unsupported: false,
            },
          },
        ],
      },
    ],
  };
}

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

test("catalog refreshes preserve saved and edited speeds", async (t) => {
  const { controller, transport, user } = await setupSettings(t, (api) => {
    const values = api.settings;

    api.handlers.update_settings = () => ({ values });

    api.handlers.get_settings = () => {
      const catalogs = api.catalogRevision === 1 ? [previewCodexWorker] : [];
      const section_input = { providers: ["codex"], catalogs };
      const sections = settingsSections({ ...section_input, values });

      return { values, defaults: values, section_input, sections };
    };
  });

  const speed = () => screen.getByRole("combobox", { name: "Default speed" });

  const save = () =>
    user.click(screen.getByRole("button", { name: "Save 1 change" }));

  await user.click(screen.getByRole("tab", { name: "Codex" }));
  await user.click(screen.getByRole("switch", { name: "Allow subagents" }));
  await save();
  await waitForSettingsSaved();

  expect(speed().textContent).toBe("Default");
  transport.catalogRevision = 1;
  await act(() => controller.refresh());

  expect(speed().textContent).toBe("Default (Standard)");
  await waitForSettingsSaved();
  await user.click(speed());
  await user.click(await screen.findByRole("option", { name: /^Fast / }));

  transport.catalogRevision = 2;
  await act(() => controller.refresh());
  expect(speed().textContent).toBe("Fast");
  await save();

  expect(transport.callsFor("update_settings").at(-1)?.args).toEqual({
    set: { models: { providers: { codex: { speed: "fast" } } } },
  });
});

test("settings edits made during a save remain as unsaved changes", async (t) => {
  const { transport, user } = await setupSettings(t, (transport) =>
    serveSettings(transport, {
      values: {
        providers: { claude: { subagents: true } },
        task: { budget: { max_cost_usd: { enabled: false, amount: 5 } } },
      },
      sections: [taskSection],
    }),
  );

  const update = Promise.withResolvers<void>();
  t.onTestFinished(() => update.resolve());

  transport.handlers.update_settings = async () => {
    await update.promise;

    return { values: {} };
  };

  await screen.findByRole("heading", { name: "Settings" });
  await user.click(screen.getByRole("switch", { name: "Allow subagents" }));
  await user.click(screen.getByRole("button", { name: "Save 1 change" }));
  await screen.findByRole("button", { name: "Working…" });

  await user.click(screen.getByRole("switch", { name: "Cost limit" }));
  update.resolve();

  await screen.findByRole("button", { name: "Save 1 change" });

  expect(
    screen
      .getByRole("switch", { name: "Cost limit" })
      .getAttribute("aria-checked"),
  ).toBe("true");

  assert.deepEqual(transport.callsFor("update_settings")[0]?.args, {
    set: { providers: { claude: { subagents: false } } },
  });
});

test("settings reveals an invalid budget in another section and saves typed models", async (t) => {
  const { transport, user } = await setupSettings(t, (transport) =>
    serveSettings(transport, {
      values: {
        task: { budget: { max_cost_usd: { enabled: false, amount: 5 } } },
      },
      sections: [
        { id: "budgets", title: "Budgets", rows: [budgetRow] },
        modelSection("models.profiles.researcher", "Researcher"),
      ],
    }),
  );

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

  const budgetsTab = screen.getByRole("tab", { name: /^Budgets/ });
  await user.click(screen.getByRole("tab", { name: /^Models/ }));
  assert.equal(budgetsTab.getAttribute("aria-selected"), "false");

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
  assert.equal(budgetsTab.getAttribute("aria-selected"), "true");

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
    serveSettings(transport, {
      values: {
        task: { budget: { max_cost_usd: { enabled: true, amount: 5 } } },
      },
      sections: [{ id: "task", title: "Task", rows: [budgetRow] }],
    }),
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
      values: {
        providers: { claude: { subagents: false } },
        task: { budget: { max_cost_usd: { enabled: false, amount: 5 } } },
        models: {
          providers: {
            claude: { model: "saved-model", reasoning_effort: "high" },
          },
        },
      },
      defaults: {
        providers: { claude: { subagents: true } },
        task: { budget: { max_cost_usd: { enabled: true, amount: 5 } } },
        models: {
          providers: { claude: { model: "", reasoning_effort: "default" } },
        },
      },
      sections: [
        taskSection,
        modelSection("models.providers.claude", "Claude"),
      ],
    }),
  );

  await screen.findByRole("heading", { name: "Settings" });
  const subagents = screen.getByRole("switch", { name: "Allow subagents" });

  // Resetting Task must preserve another section's saved override and draft.
  await user.click(screen.getByRole("tab", { name: "Models" }));
  const model = screen.getByRole("textbox", { name: "Claude model" });
  await user.clear(model);
  await pasteText(user, model, "draft-model");

  await user.click(screen.getByRole("tab", { name: "Task" }));
  await user.click(screen.getByRole("button", { name: "Reset to defaults" }));

  assert.equal(subagents.getAttribute("aria-checked"), "true");

  assert.equal(
    screen
      .getByRole("switch", { name: "Cost limit" })
      .getAttribute("aria-checked"),
    "true",
  );

  assert.equal(screen.queryAllByRole("button", { name: /^Reset/ }).length, 0);

  await user.click(screen.getByRole("tab", { name: /^Models/ }));
  assert.equal((model as HTMLInputElement).value, "draft-model");
  assert.equal(screen.getAllByRole("button", { name: /^Reset/ }).length, 1);

  assert.equal(
    screen.getByRole("combobox", { name: "Claude effort" }).textContent,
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

  const provider = (id: string, title: string) => ({
    id,
    title,
    group: "Providers",
    rows: [
      {
        kind: "switch" as const,
        path: `providers.${id}.subagents`,
        label: `${title} subagents`,
      },
    ],
  });

  const { user } = await setupSettings(t, (transport) =>
    serveSettings(transport, {
      sections: [
        { id: "task", title: "Task", rows: [budgetRow] },
        provider("claude", "Claude"),
        provider("codex", "Codex"),
      ],
    }),
  );

  await screen.findByRole("heading", { name: "Settings" });
  expect(screen.queryByRole("tab", { name: "Claude" })).toBeNull();

  await user.click(screen.getByRole("tab", { name: "Providers" }));
  screen.getByRole("heading", { name: "Claude" });

  await user.click(screen.getByRole("button", { name: "Codex" }));
  screen.getByRole("heading", { name: "Codex" });

  await user.click(screen.getByRole("tab", { name: "Task" }));
  await user.click(screen.getByRole("tab", { name: "Providers" }));
  screen.getByRole("heading", { name: "Codex" });
});

test("the service saves an export only when the host or browser can't, and never after a refusal", async (t) => {
  const { transport, user } = await setupSettings(t, (transport) => {
    serveSettings(transport, { sections: [] });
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
