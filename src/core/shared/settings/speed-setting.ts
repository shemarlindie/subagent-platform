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
 * There's none when Standard is the only one and no faster speed is saved.
 */
export function speedRow(
  provider: string,
  { cliName, displayName }: ProviderMetadata,
  models: readonly ModelChoice[],
  values: unknown,
): SettingRow[] {
  const faster = models.flatMap((model) => model.speeds ?? []);

  const path = speedPath(provider);
  const saved = scalarText(settingAt(values, path), "default");

  const choices = speedChoices(
    [...new Map(faster.map((speed) => [speed.id, speed])).values()],
    saved === "default" ? STANDARD_SPEED : saved,
  ).map(({ id, name, description }) => ({
    value: id,
    label: name,
    description,
  }));

  if (!choices.length) return [];

  const { resolvedSpeed = STANDARD_SPEED } =
    catalogEntry(models, "default") ?? {};

  const inherited = choices.find(({ value }) => value === resolvedSpeed);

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
          label: `Default (${inherited?.label})`,
          description: `Follows your ${cliName ?? displayName} settings`,
        },
        ...choices,
      ],
    },
  ];
}
