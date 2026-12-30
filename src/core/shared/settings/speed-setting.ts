import type { ProviderMetadata } from "../providers/metadata.ts";
import { catalogEntry } from "../providers/policy.ts";
import { allSpeeds, STANDARD_SPEED } from "../providers/speed.ts";
import type { ModelChoice } from "../providers/types.ts";
import { scalarText, titleCase } from "../text.ts";
import type { SettingRow } from "./document-contract.ts";
import { modelScopePath } from "./model-defaults.ts";
import { settingAt } from "./setting-path.ts";

/** The settings path of a provider's default speed. */
export const speedPath = (provider: string) =>
  `${modelScopePath(provider)}.speed`;

/** A provider’s speed menu offers Default and Standard even before discovery. */
export function speedRow(
  provider: string,
  { cliName, displayName }: ProviderMetadata,
  models: readonly ModelChoice[],
  values: unknown,
): SettingRow {
  const faster = models.flatMap((model) => model.speeds ?? []);

  const path = speedPath(provider);
  const saved = scalarText(settingAt(values, path), "default");

  const choices = allSpeeds(
    [...new Map(faster.map((speed) => [speed.id, speed])).values()],
    saved === "default" ? [] : [saved],
  ).map(({ id, name, description }) => ({
    value: id,
    label: name,
    description,
  }));

  const model = catalogEntry(models, "default");
  const resolved = model && (model.resolvedSpeed ?? STANDARD_SPEED);
  const inherited = choices.find(({ value }) => value === resolved);

  return {
    kind: "select",
    path,
    // Claude Code's pane shows every provider on one page, where menus need
    // different names.
    label: `${titleCase(provider)} default speed`,
    help: ["Faster speeds consume more usage."],
    keywords: ["fast mode", "service tier", "priority"],
    options: [
      {
        value: "default",
        label: inherited ? `Default (${inherited.label})` : "Default",
        description: `Follows your ${cliName ?? displayName} settings`,
      },
      ...choices,
    ],
  };
}
