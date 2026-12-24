/**
 * The settings, defined once: each leaf's type, default, title, help and
 * authority. The service stores and validates these values, the settings
 * document reads labels from them, and agents read their JSON Schema.
 */
import * as z from "zod";

import { once } from "../once.ts";
import { providerDefinitions } from "../providers/registry.ts";
import { speedSchema } from "../providers/speed.ts";
import {
  approvalDeciderSchema,
  approvalModeSchema,
  modelNameSchema,
  reasoningSchema,
  roles,
} from "../tasks/model.ts";
import { titleCase } from "../text.ts";
import { settingAt } from "./setting-path.ts";
import { settingMeta, settingSwitch, unwrapped } from "./setting-text.ts";

/** Characters a branch prefix may use; Git checks the whole branch name. */
export const branchPrefixPattern = "[\\w./-]*";

/**
 * Plain help shared by a setting's row and its schema description, so agents
 * and the panel read the same text. Options are named by their display labels.
 */
const settingHelp = {
  auto_register_chat:
    "When a chat starts a task, register the chat's local Git root from host directory metadata, never from task paths. Turning this off keeps projects already registered.",
  decider:
    "Who answers permission requests that a provider's own checks don't decide.",
  worktree_branch_prefix:
    "Each worktree task works on its own branch, named this prefix followed by the task ID.",
  profile_instructions:
    "New tasks using this profile follow these instructions.",
};

/** The longest custom instructions a worker profile can carry. */
export const profileInstructionsMaxLength = 4000;

// A limit keeps its amount while it's off, so turning it on restores it.
const budget = (
  title: string,
  unit: string,
  amount: number,
  keywords: string[],
) =>
  z
    .strictObject({
      enabled: z
        .boolean()
        .meta({ title: `${title} on` })
        .default(false),
      amount: z
        .number()
        .positive()
        .meta({ title: `${title} (${unit})` })
        .default(amount),
    })
    .meta({ title, keywords })
    .prefault({});

const modelScope = (label: string) =>
  z
    .strictObject({
      model: modelNameSchema.meta({ title: `${label} model` }).default(""),
      reasoning_effort: reasoningSchema
        .meta({ title: `${label} reasoning` })
        .default("default"),
    })
    .prefault({});

/** A provider's defaults also hold a speed. */
const providerScope = (label: string) =>
  modelScope(label)
    .unwrap()
    .extend({
      speed: speedSchema
        .meta({
          title: `${label} default speed`,
          description:
            "The speed of new tasks. default follows the provider's own settings. Otherwise use standard or the ID of a speed from list_workers. Faster speeds cost more, so set one only when the user asks.",
        })
        .default("default"),
    })
    .prefault({});

const scopes = <T extends string, S extends z.ZodType>(
  ids: readonly T[],
  scope: (label: string) => S,
) =>
  z.strictObject(
    Object.fromEntries(ids.map((id) => [id, scope(titleCase(id))])) as Record<
      T,
      S
    >,
  );

const profileSettings = (label: string) =>
  z
    .strictObject({
      instructions: z
        .string()
        .max(profileInstructionsMaxLength)
        .meta({
          title: `${label} custom instructions`,
          description: settingHelp.profile_instructions,
        })
        .default(""),
    })
    .prefault({});

// `userOnly` subtrees change only with the user's authority.
const panelSchema = z
  .strictObject({
    row_icons: settingSwitch(
      false,
      "Worker icons in task list",
      "Show each task's worker profile icon before its title.",
      ["profile", "researcher", "reviewer", "implementer", "row"],
    ),
    plan_usage_meter: settingSwitch(
      false,
      "Plan usage meter",
      "Show the worker account’s plan usage beside Settings.",
      ["usage", "limits", "rate limit", "quota", "header"],
    ),
    attachment_wrap_lines: settingSwitch(
      false,
      "Wrap lines in attachment previews",
      "Wrap long lines instead of scrolling sideways. Set from the preview's options menu.",
    ),
    changes_wrap_lines: settingSwitch(
      false,
      "Wrap lines in Changes previews",
      "Wrap long lines in changed files and diffs instead of scrolling sideways. Set from the preview's options menu.",
    ),
  })
  .meta({ userOnly: true })
  .prefault({});

// Schemas build on first use, after providers register their settings.

/** Settings each host saves for itself, since they choose the worker. */
const hostSettingsSchema = once(() =>
  z.strictObject({
    task: z.strictObject({
      // Has no static default: see `settingsDefaults`. Updates must name an
      // enabled provider, and reads replace one that's no longer enabled.
      provider: z.string().meta({ title: "Provider" }),
    }),
    models: z
      .strictObject({ profiles: scopes(roles, modelScope).prefault({}) })
      .prefault({}),
  }),
);

export const sharedSettingsSchema = once(() =>
  z.strictObject({
    // Defaults for `start_task`, under its field names.
    task: z.strictObject({
      worker_profile: z
        .enum(roles)
        .meta({ title: "Worker profile" })
        .default("implementer"),
      workspace_strategy: z
        .enum(["worktree", "current_repo"])
        .meta({
          title: "Workspace",
          description:
            "A project with no Git commit always uses the project folder, because worktrees need a commit.",
        })
        .default("current_repo"),
      // Git checks the whole name when a worktree is created.
      worktree_branch_prefix: z
        .string()
        .max(100)
        .regex(
          new RegExp(`^${branchPrefixPattern}$`),
          "Use letters, digits, '.', '_', '-' and '/'",
        )
        .meta({
          title: "Worktree branch prefix",
          description: settingHelp.worktree_branch_prefix,
        })
        .default("agent/"),
      budget: z
        .strictObject({
          max_cost_usd: budget("Cost limit", "USD", 5, [
            "spending",
            "price",
            "cost budget",
          ]),
          max_runtime_minutes: budget("Runtime limit", "minutes", 20, [
            "timeout",
            "time limit",
            "duration",
          ]),
        })
        .prefault({}),
    }),
    models: z
      .strictObject({
        providers: scopes(
          providerDefinitions().map(({ id }) => id),
          providerScope,
        ).prefault({}),
      })
      .prefault({}),
    // Instructions steer future workers, so only the user changes them.
    profiles: z
      .strictObject(
        Object.fromEntries(
          roles.map((role) => [role, profileSettings(titleCase(role))]),
        ) as Record<(typeof roles)[number], ReturnType<typeof profileSettings>>,
      )
      .meta({ userOnly: true })
      .prefault({}),
    approvals: z
      .strictObject({
        decider: approvalDeciderSchema
          .meta({
            title: "Approval decision maker",
            description: settingHelp.decider,
          })
          .default("user"),
        execution_mode: approvalModeSchema
          .meta({
            title: "Execution approval mode",
            description:
              "Default for execution providers: ask user, delegate to the parent agent, auto-approve within the sandbox, or deny execution requests. Native permission settings are independent.",
          })
          .default("ask_user"),
      })
      .meta({ userOnly: true })
      .prefault({}),
    projects: z
      .strictObject({
        auto_register_chat: z
          .boolean()
          .meta({
            title: "Automatically add chat projects",
            description: settingHelp.auto_register_chat,
          })
          .default(true),
      })
      .meta({ userOnly: true })
      .prefault({}),
    providers: z
      .strictObject(
        Object.fromEntries(
          providerDefinitions().flatMap(({ id, settings }) =>
            settings ? [[id, settings.schema] as const] : [],
          ),
        ),
      )
      .meta({ userOnly: true })
      .prefault({}),
    // How the panel looks. It reads these with every view.
    panel: panelSchema,
  }),
);

/** Every setting, as a host reads and changes them. */
const settingsSchema = once(() => {
  const host = hostSettingsSchema().shape;
  const shared = sharedSettingsSchema().shape;

  return z.strictObject({
    ...shared,
    task: z.strictObject({ ...host.task.shape, ...shared.task.shape }),
    models: z
      .strictObject({
        ...shared.models.unwrap().shape,
        ...host.models.unwrap().shape,
      })
      .prefault({}),
  });
});

export type SharedSettings = z.infer<ReturnType<typeof sharedSettingsSchema>>;
export type SettingsValues = z.infer<ReturnType<typeof settingsSchema>>;

/** The settings the panel applies to its own display. */
export type PanelSettings = SettingsValues["panel"];

/** Panel settings before the first view brings the saved ones. */
export const panelSettingsDefaults: PanelSettings = panelSchema.parse({});

/** A new user's settings, with the given default provider. */
export const settingsDefaults = (provider: string): SettingsValues =>
  settingsSchema().parse({ task: { provider } });

/** The schema at a dotted path, or undefined when the path isn't a setting. */
export function settingSchemaAt(
  path: string,
  root: z.ZodType = settingsSchema(),
): z.ZodType | undefined {
  let current: z.ZodType | undefined = root;

  for (const key of path.split(".")) {
    const object = current && unwrapped(current);
    if (!(object instanceof z.ZodObject)) return undefined;
    const shape = object.shape as Record<string, z.ZodType>;
    current = Object.hasOwn(shape, key) ? shape[key] : undefined;
  }

  return current;
}

/** Whether a path, or any group holding it, is marked user-only. */
export function userOnlySetting(path: string) {
  const keys = path.split(".");

  return keys.some((_, index) => {
    const schema = settingSchemaAt(keys.slice(0, index + 1).join("."));

    return schema !== undefined && settingMeta(schema).userOnly === true;
  });
}

/** Whether each host saves its own value for a path. */
export const hostSetting = (path: string) =>
  settingSchemaAt(path, hostSettingsSchema()) !== undefined;

/** Every leaf path present in nested values, in order. */
export function settingPaths(values: unknown, prefix = ""): string[] {
  if (values === null || typeof values !== "object" || Array.isArray(values)) {
    return prefix ? [prefix] : [];
  }

  return Object.entries(values).flatMap(([key, value]) =>
    settingPaths(value, prefix ? `${prefix}.${key}` : key),
  );
}

/** Nested settings with one leaf set, creating the groups it needs. */
export function withSetting<T extends Record<string, unknown>>(
  values: T,
  path: string,
  value: unknown,
): T {
  const [key, ...rest] = path.split(".");

  if (!key) return values;

  const current = values[key];

  return {
    ...values,
    [key]: rest.length
      ? withSetting(
          current !== null && typeof current === "object"
            ? (current as Record<string, unknown>)
            : {},
          rest.join("."),
          value,
        )
      : value,
  };
}

/** Merges a partial update into settings: groups merge, leaves replace. */
export function mergeSettings<T extends Record<string, unknown>>(
  values: T,
  update: Record<string, unknown>,
): T {
  return settingPaths(update).reduce(
    (merged, path) => withSetting(merged, path, settingAt(update, path)),
    values,
  );
}

/**
 * The update schema: every key optional, defaults removed and objects strict,
 * so unknown paths fail and each leaf keeps its title.
 */
function deepPartial(schema: z.ZodObject): z.ZodObject {
  const shape = schema.shape as Record<string, z.ZodType>;

  const partial = z.strictObject(
    Object.fromEntries(
      Object.entries(shape).map(([key, value]) => {
        const inner = unwrapped(value);

        return [
          key,
          (inner instanceof z.ZodObject
            ? deepPartial(inner)
            : inner
          ).optional(),
        ];
      }),
    ),
  );

  const meta = settingMeta(schema);

  return Object.keys(meta).length ? partial.meta(meta) : partial;
}

export const settingsPatchSchema = once(() => deepPartial(settingsSchema()));

/** What a user can have saved in one host. */
export const hostSettingsPatchSchema = once(() =>
  deepPartial(hostSettingsSchema()),
);
