import { catalogEntry } from "../providers/policy.ts";
import {
  accountSpeeds,
  speedChoices,
  STANDARD_SPEED,
} from "../providers/speed.ts";
import type { ModelChoice } from "../providers/types.ts";
import { scalarText, titleCase } from "../text.ts";
import type { SettingRow } from "./document-contract.ts";
import { modelScopePath } from "./model-defaults.ts";
import { settingAt } from "./setting-path.ts";

type SpeedRow = Extract<SettingRow, { kind: "select" }>;

/** The settings path of a provider's default speed. */
export const speedPath = (provider: string) =>
  `${modelScopePath(provider)}.speed`;

/** A provider's default speed setting. `withSpeeds` adds its choices. */
export const speedRow = (provider: string, help: string): SpeedRow => ({
  kind: "select",
  path: speedPath(provider),
  // Claude Code's pane shows every provider on one page, where menus need
  // different names.
  label: `${titleCase(provider)} default speed`,
  help: [help],
  keywords: ["fast mode", "service tier", "priority"],
  options: [],
});

/**
 * The setting with the speeds an account's models offer, or nothing when
 * Standard is the only one. `source` names whose settings the default follows.
 */
export function withSpeeds(
  row: SpeedRow,
  source: string,
  models: readonly ModelChoice[],
  values: unknown,
): SpeedRow[] {
  const choices = speedChoices(accountSpeeds(models)).map(
    ({ id, name, description }) => ({ value: id, label: name, description }),
  );

  if (!choices.length) return [];

  const inherited =
    catalogEntry(models, "default")?.resolvedSpeed ?? STANDARD_SPEED;

  const saved = scalarText(settingAt(values, row.path), "default");

  const label = (speed: string) =>
    choices.find(({ value }) => value === speed)?.label ?? titleCase(speed);

  return [
    {
      ...row,
      options: [
        {
          value: "default",
          label: `Default (${label(inherited)})`,
          description: `Follows your ${source} settings`,
        },
        ...choices,
        // A saved speed stays selectable when the account no longer offers it.
        ...(saved === "default" || choices.some(({ value }) => value === saved)
          ? []
          : [{ value: saved, label: label(saved) }]),
      ],
    },
  ];
}
