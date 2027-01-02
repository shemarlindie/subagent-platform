import type { ActiveRuntime } from "../about/types.ts";
import { WORKER_DEFAULTS_HELP } from "../providers/policy.ts";
import {
  providerDefinitions,
  providerSettingsFor,
} from "../providers/registry.ts";
import { roles } from "../tasks/model.ts";
import { scalarText, titleCase } from "../text.ts";
import type {
  HelpPart,
  SettingOption,
  SettingRow,
  SettingSection,
} from "./document-types.ts";
import { modelScopePath } from "./model-defaults.ts";
import { modelScopes, type ScopeInput } from "./model-scope.ts";
import { settingAt } from "./setting-path.ts";
import { settingText } from "./setting-text.ts";
import {
  branchPrefixPattern,
  profileInstructionsMaxLength,
  settingSchemaAt,
  type SettingsValues,
} from "./settings-schema.ts";
import { speedRow } from "./speed-setting.ts";

export type {
  HelpPart,
  ModelScope,
  ProseSetting,
  SettingRow,
  SettingSection,
} from "./document-types.ts";

/** What the settings page shows and edits. */
export interface SettingsDocument {
  values: SettingsValues;
  /** What each setting resets to. */
  defaults: SettingsValues;
  sections: SettingSection[];
  /** What the page rebuilds the sections from as the user edits. */
  section_input: Omit<ScopeInput, "values">;
  /** Set when the service belongs to a Windows PC, where the user can move it. */
  runtime?: ActiveRuntime;
}

// Agents read this in an effort field's description, and the panel shows it
// beside a scope flagged `unsupported`.
export const unsupportedEffortWarning =
  "This model doesn't support this level. New tasks use the default.";

/** Help parts, with a link to a setting the panel doesn't show as plain text. */
const withHelp = (parts: HelpPart[], shown: unknown) =>
  parts.map((part) =>
    typeof part === "string" || settingAt(shown, part.setting) !== undefined
      ? part
      : part.text,
  );

/** A row's path with the label and help its schema defines. */
function described(path: string) {
  const schema = settingSchemaAt(path);
  if (!schema) throw new Error(`Unknown setting ${path}`);

  return { path, ...settingText(schema) };
}

const options = (labels: Record<string, string>): SettingOption[] =>
  Object.entries(labels).map(([value, label]) => ({ value, label }));

/** The dialog's sections, in display order. */
export function settingsSections(
  input: ScopeInput,
  scopes = modelScopes(input),
): SettingSection[] {
  const { values, providers } = input;
  const enabledSettings = providerSettingsFor(providers);

  const policies = enabledSettings.flatMap(({ id, settings }) => {
    const policy = input.catalogs.find(
      (catalog) => catalog.provider === id,
    )?.policy;

    return policy ? [{ id, presentation: settings.policy, policy }] : [];
  });

  const applyPolicy = (row: SettingRow) =>
    policies.reduce(
      (current, { presentation, policy }) =>
        presentation.settingRow(current, policy, values),
      row,
    );

  // Each model section explains inheritance from its own rows' side and links
  // to the other section's exact setting; the defaults stand in for "the
  // task's" profile and provider.
  const modelPath = (scope: unknown) =>
    `${modelScopePath(scalarText(scope))}.model`;

  const taskProvider = scalarText(settingAt(values, "task.provider"));
  const profileModel = modelPath(settingAt(values, "task.worker_profile"));
  const providerModel = modelPath(taskProvider);

  // New tasks inherit the saved provider's defaults.
  const taskCatalog = input.catalogs.find(
    ({ provider }) => provider === taskProvider,
  );

  const inherit = providerDefinitions()
    .find(({ id }) => id === taskProvider)
    ?.settings?.policy.inheritHelp(
      taskCatalog?.policy,
      taskCatalog?.models ?? [],
    ) ?? [WORKER_DEFAULTS_HELP];

  const defaultsHelp = withHelp(
    [
      "The task's ",
      { text: "worker profile", setting: profileModel },
      " defaults override these. Inherit uses ",
      ...inherit,
      " Task choices override all defaults.",
    ],
    values,
  );

  const profilesHelp = withHelp(
    [
      "A profile's tasks run on the provider its model belongs to. Inherit runs on the default provider and uses its ",
      { text: "provider", setting: providerModel },
      " default, then ",
      ...inherit,
      " Task choices override profile defaults.",
    ],
    values,
  );

  const additionalTools = described("chat.additional_tools");

  return [
    {
      id: "task",
      title: "Task defaults",
      rows: [
        {
          kind: "select",
          ...described("task.provider"),
          options: providers.map((value) => ({
            value,
            label: titleCase(value),
          })),
        },
        {
          kind: "select",
          ...described("task.worker_profile"),
          options: roles.map((value) => ({ value, label: titleCase(value) })),
        },
        {
          kind: "select",
          ...described("task.workspace_strategy"),
          options: options({
            current_repo: "Project folder",
            worktree: "Isolated worktree",
          }),
        },
        {
          kind: "text",
          ...described("task.worktree_branch_prefix"),
          maxLength: 100,
          pattern: branchPrefixPattern,
        },
        {
          kind: "budget",
          ...described("task.budget.max_cost_usd"),
          unit: "USD",
          min: 0.01,
        },
      ],
    },
    // Each provider's own settings, with its managed policy when it reports one.
    ...enabledSettings.map(({ id, metadata, settings }) => {
      const policy = policies.find((entry) => entry.id === id);

      const models =
        input.catalogs.find(({ provider }) => provider === id)?.models ?? [];

      // A fixture can borrow another provider’s settings without its model defaults.
      const rows = providers.includes(id)
        ? settings.rows.toSpliced(1, 0, speedRow(id, metadata, models, values))
        : settings.rows;

      return {
        id,
        title: metadata.displayName,
        group: "Providers",
        help: ["Session restrictions apply with every permission choice."],
        ...(policy?.policy.managed
          ? {
              policyGroups: [
                {
                  title: "Managed policy",
                  ...policy.presentation.describe(policy.policy),
                },
              ],
            }
          : {}),
        rows: rows.map((row) => {
          const reason =
            row.kind === "switch" && input.unavailableSwitches?.[row.path];

          if (!reason) {
            const shown = applyPolicy(row);
            if (shown.kind !== "select") return shown;
            const warning = input.warnings?.[shown.path];
            if (!warning) return shown;

            return {
              ...shown,
              warning: [shown.warning, warning].filter(Boolean).join(" "),
              sandboxSetup: input.sandboxSetups?.[shown.path],
            };
          }

          // A saved requirement can still be turned off.
          return settingAt(values, row.path) === true
            ? {
                ...row,
                help: undefined,
                warning: `${reason} Tasks can't start while this is on.`,
              }
            : { ...row, help: [reason], lockedValue: false };
        }),
      };
    }),
    {
      id: "approvals",
      title: "Chat and approvals",
      rows: (
        [
          {
            kind: "select",
            ...described("approvals.decider"),
            options: options({ user: "User", parent_agent: "Parent agent" }),
          },
          { kind: "switch", ...described("projects.auto_register_chat") },
          {
            kind: "switch",
            ...additionalTools,
            // Codex reuses a loaded tool list in new chats.
            help: [
              ...(additionalTools.help ?? []),
              " Changes take effect after a restart.",
            ],
          },
        ] satisfies SettingRow[]
      ).map(applyPolicy),
    },
    // One section per tier keeps the many model/effort pairs in two tables.
    {
      id: "models",
      title: "Model defaults",
      help: defaultsHelp,
      rows: [
        {
          kind: "models",
          scopes: scopes
            .filter((info) => info.providerScope)
            .map(({ row }) => row),
        },
      ],
    },
    {
      id: "profile-models",
      title: "Worker profiles",
      help: profilesHelp,
      rows: [
        {
          kind: "models",
          scopes: scopes
            .filter((info) => !info.providerScope)
            .map(({ row }) => ({
              ...row,
              instructions: {
                ...described(`profiles.${row.id}.instructions`),
                maxLength: profileInstructionsMaxLength,
              },
            })),
        },
      ],
    },
    {
      id: "appearance",
      title: "Appearance",
      rows: [
        { kind: "switch", ...described("panel.row_icons") },
        { kind: "switch", ...described("panel.plan_usage_meter") },
      ],
    },
  ];
}
