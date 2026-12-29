import { z } from "zod";

import { logError } from "../../../../core/service/platform/logging/logger.ts";
import { within } from "../../../../core/service/platform/timeout.ts";
import type { ModelChoice } from "../../../../core/shared/providers/types.ts";
import { reasoningLevels } from "../../../../core/shared/tasks/reasoning.ts";
import type { AppServerClient } from "../runtime/app-server-client.ts";
import { listPages } from "../runtime/list-entries.ts";
import { integrationConfig } from "./integrations.ts";
import { readRequirements } from "./managed-policy.ts";
import { catalogSpeeds, tierSpeed, type Features } from "./speed.ts";

const effort = z.enum(reasoningLevels);

const catalogModel = z.object({
  id: z.string(),
  model: z.string(),
  displayName: z.string(),
  description: z.string(),
  isDefault: z.boolean(),
  hidden: z.boolean(),
  defaultReasoningEffort: z.string(),
  supportedReasoningEfforts: z.array(z.object({ reasoningEffort: z.string() })),
  serviceTiers: z
    .array(
      z.object({ id: z.string(), name: z.string(), description: z.string() }),
    )
    .optional(),
});

type CatalogModel = z.infer<typeof catalogModel>;

/** What managed policy, then the user's settings, choose for new threads. */
type ThreadDefaults = {
  model?: string | null;
  effort?: string | null;
  tier?: string | null;
  features: Features[];
};

const configRead = z.object({
  config: integrationConfig.pick({
    model: true,
    model_reasoning_effort: true,
    service_tier: true,
    features: true,
  }),
});

const versionedName = /^gpt-(\d+(?:\.\d+)*)[ -](.+)$/i;

/** Shortens labels such as GPT-6.2-Sol to 6.2 Sol and keeps others verbatim. */
function modelLabel(displayName: string) {
  const match = versionedName.exec(displayName);

  return match ? `${match[1]} ${match[2]}` : displayName;
}

function modelChoice(
  model: CatalogModel,
  defaults: ThreadDefaults,
): ModelChoice {
  const levels = model.supportedReasoningEfforts.flatMap((entry) => {
    const parsed = effort.safeParse(entry.reasoningEffort);

    return parsed.success ? [parsed.data] : [];
  });

  const speeds = catalogSpeeds(model.serviceTiers ?? [], defaults.features);
  const speed = tierSpeed(defaults.tier);

  return {
    value: model.model,
    resolvedModel: model.model,
    displayName: modelLabel(model.displayName),
    description: model.description,
    supportsEffort: levels.length > 0,
    supportedEffortLevels: levels,
    resolvedEffort: effort.safeParse(
      defaults.effort ?? model.defaultReasoningEffort,
    ).data,
    ...(speeds.length && { speeds }),
    ...(speeds.some(({ id }) => id === speed) && { resolvedSpeed: speed }),
  };
}

/**
 * The Default entry, for the model a thread runs when its task names none.
 * Codex marks its own default in the catalog, which settings and managed policy
 * override. The model they choose can be hidden or missing from the catalog.
 */
function defaultChoice(
  models: CatalogModel[],
  defaults: ThreadDefaults,
): ModelChoice[] {
  const model = models.find((entry) =>
    defaults.model ? entry.model === defaults.model : entry.isDefault,
  );

  const named = { value: "default", displayName: "Default" };
  if (model) return [{ ...modelChoice(model, defaults), ...named }];
  if (!defaults.model) return [];

  return [
    {
      ...named,
      resolvedModel: defaults.model,
      description: `Use the default model (currently ${defaults.model})`,
      resolvedEffort: effort.safeParse(defaults.effort).data,
    },
  ];
}

export async function discoverModels(client: AppServerClient, cwd?: string) {
  let partial = false;
  const models: CatalogModel[] = [];
  const defaults: ThreadDefaults = { features: [] };

  async function readPages() {
    const [{ config }, managed] = await Promise.all([
      client
        // A cwd opts into project layers, even inside the service data folder.
        .request("config/read", cwd ? { cwd } : {})
        .then((result) => configRead.parse(result)),
      readRequirements(client),
    ]);

    const required = managed?.models?.newThread;

    defaults.model = required?.model ?? config.model;

    defaults.effort =
      required?.modelReasoningEffort ?? config.model_reasoning_effort;

    defaults.tier = required?.serviceTier ?? config.service_tier;
    defaults.features = [config.features, managed?.featureRequirements];

    let malformed: z.ZodError | undefined;

    const pages = listPages(client, "model/list", z.unknown(), {
      includeHidden: true,
    });

    for await (const page of pages) {
      for (const raw of page) {
        const parsed = catalogModel.safeParse(raw);
        if (parsed.success) models.push(parsed.data);
        else malformed = parsed.error;
      }
    }

    if (malformed) throw malformed;
  }

  try {
    await within(readPages(), "Codex model discovery timed out.", 8000);
  } catch (error) {
    if (!models.length) throw error;
    partial = true;
    logError("provider.partial_model_catalog", error);
  }

  if (!models.length) {
    throw new Error(
      "Codex returned no available models. Check your sign-in and connection.",
    );
  }

  return {
    partial,
    models: [
      ...defaultChoice(models, defaults),
      ...models
        .filter(({ hidden }) => !hidden)
        .map((model) => modelChoice(model, defaults)),
    ],
  };
}
