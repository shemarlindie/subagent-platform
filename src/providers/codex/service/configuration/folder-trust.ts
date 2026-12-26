import { stat } from "node:fs/promises";
import { join } from "node:path";

import { z } from "zod";

import type { ProviderFolderTrust } from "../../../../core/service/features/providers/folder-trust.ts";
import type {
  ProjectInspection,
  ProviderProjectSettings,
} from "../../../../core/service/features/providers/project-settings.ts";
import { logEvent } from "../../../../core/service/platform/logging/logger.ts";
import type {
  FolderDecision,
  FolderTrust,
} from "../../../../core/shared/projects/folder-trust.ts";
import { codexSettings, storedOptions } from "../../shared/settings.ts";
import type { AppServerClient } from "../runtime/app-server-client.ts";
import {
  configLayer,
  integrationConfig,
  isParentPlugin,
  parentServers,
} from "./integrations.ts";
import { folderDecisionSource } from "./project-trust.ts";

const response = z.object({
  layers: z.array(
    configLayer.extend({
      version: z.string(),
      config: z.record(z.string(), z.unknown()),
    }),
  ),
});

type Client = Pick<AppServerClient, "request"> &
  Partial<Pick<AppServerClient, "home">>;

async function configuration(client: Client, repository: string) {
  const { layers } = response.parse(
    await client.request("config/read", {
      cwd: repository,
      includeLayers: true,
    }),
  );

  const user = layers.find((layer) => layer.name.type === "user");

  if (!user) {
    throw new Error(
      "Codex did not return the user configuration version. Retry the trust check.",
    );
  }

  // Project files cannot supply their own trust decisions. Native layers arrive highest priority first.
  const projects = Object.assign(
    {},
    ...layers
      .filter((layer) => layer.name.type !== "project" && !layer.disabledReason)
      .reverse()
      .map((layer) =>
        integrationConfig.shape.projects.parse(layer.config.projects),
      ),
  );

  const decision = await folderDecisionSource(repository, projects);
  const projectLayers = layers.filter((layer) => layer.name.type === "project");

  const enabled =
    projectLayers.length > 0 &&
    projectLayers.every((layer) => !layer.disabledReason);

  let effective = decision?.choice ?? null;
  if (enabled && effective !== "untrusted") effective = "trusted";
  else if (projectLayers.length && decision) effective = "untrusted";

  const trust: FolderTrust = {
    repository,
    effective,
    source: decision?.source,
    version: user.version,
  };

  return { trust, layers, projects };
}

async function read(client: Client, repository: string) {
  return (await configuration(client, repository)).trust;
}

const startupActions = z.object({
  hooks: z.unknown().optional(),
  plugins: z
    .record(z.string(), z.object({ enabled: z.boolean().nullish() }))
    .nullish(),
  mcp_servers: z
    .record(
      z.string(),
      z.object({ enabled: z.boolean().nullish(), url: z.string().nullish() }),
    )
    .nullish(),
});

/** A command can operate on the checkout even when its own path looks unrelated. */
async function personalStartup(
  home: string | undefined,
  { layers }: Awaited<ReturnType<typeof configuration>>,
) {
  if (!home) return true;

  for (const layer of layers) {
    if (layer.disabledReason || layer.name.type === "project") continue;
    const { mcp_servers, plugins, hooks } = startupActions.parse(layer.config);
    if (hooks) return true;

    for (const [id, value] of Object.entries(plugins ?? {})) {
      if (!isParentPlugin(id) && value.enabled !== false) return true;
    }

    for (const [name, value] of Object.entries(mcp_servers ?? {})) {
      if (
        !parentServers.includes(name) &&
        value.enabled !== false &&
        !value.url
      ) {
        return true;
      }
    }
  }

  return stat(join(home, "hooks.json")).then(
    () => true,
    (error: NodeJS.ErrnoException) => error.code !== "ENOENT",
  );
}

async function inspect(
  client: Client,
  {
    repository,
    settings,
    workspace,
    commit,
  }: Parameters<ProviderProjectSettings["inspect"]>[0],
): Promise<ProjectInspection> {
  const { project_config: enabled, integrations } =
    codexSettings.parse(settings);

  const config = await configuration(client, repository);
  const { trust } = config;
  let source = trust.source ?? repository;
  let effective = trust.effective;

  if (workspace && effective !== "untrusted") {
    // Before creation Git has no link to inspect. An exact override can already refuse it.
    const actual = commit
      ? config.projects[workspace]?.trust_level
      : (await read(client, workspace)).effective;

    if (
      actual === "untrusted" ||
      (!commit && actual !== "trusted" && effective === "trusted")
    ) {
      effective = "untrusted";
      source = workspace;
    }
  }

  const startup =
    integrations &&
    effective !== "trusted" &&
    (await personalStartup(client.home, config));

  let review: ProjectInspection["review"];

  if (enabled && effective === null) {
    review = "trust";
  } else if ((enabled && effective === "untrusted") || startup) {
    review = "restricted";
  }

  return {
    source,
    home: client.home,
    trustVersion: trust.version,
    trust: effective,
    settings: enabled && effective === "trusted",
    settings_off: !enabled,
    servers: integrations,
    integrations,
    skills: enabled,
    review,
  };
}

/** A start cannot replace a decision made in another session. */
async function write(
  client: Client,
  { repository, version, choice }: FolderDecision,
  check: () => void,
  expectedHome?: string,
) {
  if (expectedHome && client.home !== expectedHome) {
    throw new Error("The Codex home changed. Review the folder again.");
  }

  let state = await read(client, repository);
  let error: string | undefined;

  if (state.version !== version || (expectedHome && state.effective !== null)) {
    error =
      "Codex configuration changed. Review the current status and try again.";
  } else {
    check();

    try {
      const result = z.object({ status: z.string() }).parse(
        await client.request("config/value/write", {
          keyPath: "projects." + JSON.stringify(repository) + ".trust_level",
          value: choice,
          mergeStrategy: "replace",
          expectedVersion: state.version,
        }),
      );

      if (result.status !== "ok") {
        error = "Codex did not apply the requested trust.";
      }
    } catch (cause) {
      error =
        cause instanceof Error
          ? cause.message
          : "Codex could not save folder trust.";
    }

    state = await read(client, repository);

    if (state.effective !== choice || state.source !== repository) {
      error ??=
        "The effective Codex trust differs from your choice. Review it and try again.";
    }
  }

  return { folder_trust: state, error };
}

type WithClient = <T>(
  operation: (client: Client) => Promise<T>,
  cwd: string,
) => Promise<T>;

/** Freeze the reviewed sources and skill availability into the selected worker's turn. */
export const applyCodexScope: ProviderProjectSettings["apply"] = (
  task,
  scope,
) => {
  const options = storedOptions.parse(task.provider_options?.codex);
  options.project_config = scope.settings;

  options.restricted_skills =
    !scope.settings && scope.skills ? true : undefined;

  options.integrations = scope.servers;
  delete options.project_trust_from_turn;
  task.provider_options = { codex: options };
};

export function codexFolderTrust(
  connect: WithClient,
): ProviderFolderTrust & Pick<ProviderProjectSettings, "inspect"> {
  const listeners = new Set<() => void>();

  const save: ProviderFolderTrust["write"] = async (
    decision,
    check,
    expectedHome,
  ) => {
    const started = performance.now();
    let outcome = "failed";

    try {
      const result = await connect(
        (client) => write(client, decision, check, expectedHome),
        decision.repository,
      );

      outcome = result.error ? "needs_review" : "verified";

      return result;
    } finally {
      for (const changed of listeners) changed();

      logEvent(
        outcome === "verified" ? "info" : "warn",
        "codex.folder_trust_write",
        {
          choice: decision.choice,
          outcome,
          duration_ms: performance.now() - started,
        },
      );
    }
  };

  return {
    inspect: (context) =>
      connect(
        (client) => inspect(client, context),
        context.workspace && !context.commit
          ? context.workspace
          : context.repository,
      ),
    read: (repository) =>
      connect((client) => read(client, repository), repository),
    write: save,
    watch: (listener) => void listeners.add(listener),
  };
}
