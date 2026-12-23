import type { ProviderMetadata } from "../providers/metadata.ts";
import { catalogEntry } from "../providers/policy.ts";
import { speedChoices, STANDARD_SPEED } from "../providers/speed.ts";
import type { ModelChoice } from "../providers/types.ts";
import { scalarText, titleCase } from "../text.ts";
import type { SettingRow } from "./document-contract.ts";
import { modelScopePath } from "./model-defaults.ts";
import { settingAt } from "./setting-path.ts";

/** The settings path of a provider's default speed. */
export const speedPath = (provider: string) =>
  `${modelScopePath(provider)}.speed`;

/**
 * A provider's default speed setting, with every speed its models offer.
 * There's none when Standard is the only one.
 */
export function speedRow(
  provider: string,
  { cliName, displayName }: ProviderMetadata,
  models: readonly ModelChoice[],
  values: unknown,
): SettingRow[] {
  const faster = models.flatMap((model) => model.speeds ?? []);

  const choices = speedChoices([
    ...new Map(faster.map((speed) => [speed.id, speed])).values(),
  ]).map(({ id, name, description }) => ({
    value: id,
    label: name,
    description,
  }));

  if (!choices.length) return [];

  const label = (speed: string) =>
    choices.find(({ value }) => value === speed)?.label ?? titleCase(speed);

  const path = speedPath(provider);
  const saved = scalarText(settingAt(values, path), "default");

  const inherited =
    catalogEntry(models, "default")?.resolvedSpeed ?? STANDARD_SPEED;

  // A saved speed stays selectable when the account no longer offers it.
  const missing =
    saved !== "default" && !choices.some(({ value }) => value === saved);

  return [
    {
      kind: "select",
      path,
      // Claude Code's pane shows every provider on one page, where menus need
      // different names.
      label: `${titleCase(provider)} default speed`,
      help: ["For new tasks. Faster speeds cost more."],
      keywords: ["fast mode", "service tier", "priority"],
      options: [
        {
          value: "default",
          label: `Default (${label(inherited)})`,
          description: `Follows your ${cliName ?? displayName} settings`,
        },
        ...choices,
        ...(missing ? [{ value: saved, label: label(saved) }] : []),
      ],
    },
  ];
}
