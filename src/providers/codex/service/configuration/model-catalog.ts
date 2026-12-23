import { z } from "zod";

import { logError } from "../../../../core/service/platform/logging/logger.ts";
import { within } from "../../../../core/service/platform/timeout.ts";
import type { ModelChoice } from "../../../../core/shared/providers/types.ts";
import { reasoningLevels } from "../../../../core/shared/tasks/reasoning.ts";
import type { AppServerClient } from "../runtime/app-server-client.ts";
import { listPages } from "../runtime/list-entries.ts";
import { integrationConfig } from "./integrations.ts";
import { readRequirements } from "./managed-policy.ts";
import { catalogSpeeds, tierSpeed } from "./speed.ts";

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

/** What the user's settings and managed policy choose for new threads. */
type ThreadDefaults = {
  effort: string | null | undefined;
  tier: string | null | undefined;
  features: Parameters<typeof catalogSpeeds>[1][];
};

const configRead = z.object({
  config: integrationConfig.pick({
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

function addModel(
  models: ModelChoice[],
  model: z.infer<typeof catalogModel>,
  defaults: ThreadDefaults,
) {
  const levels = model.supportedReasoningEfforts.flatMap((entry) => {
    const parsed = effort.safeParse(entry.reasoningEffort);

    return parsed.success ? [parsed.data] : [];
  });

  const speeds = catalogSpeeds(model.serviceTiers ?? [], ...defaults.features);
  const speed = tierSpeed(defaults.tier);

  const choice = {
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

  if (model.isDefault) {
    models.unshift({ ...choice, value: "default", displayName: "Default" });
  }

  models.push(choice);
}

export async function discoverModels(client: AppServerClient, cwd: string) {
  const models: ModelChoice[] = [];

  async function readPages() {
    const [{ config }, managed] = await Promise.all([
      client
        .request("config/read", { cwd })
        .then((result) => configRead.parse(result)),
      readRequirements(client),
    ]);

    const required = managed?.models?.newThread;

    const defaults = {
      effort: required?.modelReasoningEffort ?? config.model_reasoning_effort,
      tier: required?.serviceTier ?? config.service_tier,
      features: [config.features, managed?.featureRequirements],
    };

    let malformed: z.ZodError | undefined;

    for await (const page of listPages(client, "model/list", z.unknown())) {
      for (const raw of page) {
        const parsed = catalogModel.safeParse(raw);

        if (!parsed.success) {
          malformed = parsed.error;
          continue;
        }

        if (!parsed.data.hidden) {
          addModel(models, parsed.data, defaults);
        }
      }
    }

    if (malformed) throw malformed;
  }

  try {
    await within(readPages(), "Codex model discovery timed out.", 8000);
  } catch (error) {
    if (!models.length) throw error;
    logError("provider.partial_model_catalog", error);
  }

  if (!models.length) {
    throw new Error(
      "Codex returned no available models. Check your sign-in and connection.",
    );
  }

  return [...models];
}
