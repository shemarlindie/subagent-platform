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
  TrustPrompt,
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
    version: trust.version,
    trust: effective,
    settings: enabled && effective === "trusted",
    settings_off: !enabled,
    servers: integrations,
    integrations,
    skills: enabled,
    review,
  };
}

type TrustChange = Omit<FolderDecision, "version"> & { version?: string };

/** Apply a reviewed choice, then verify it for the project and any separate task worktree. */
async function write(
  client: Client,
  { repository, version, choice }: TrustChange,
  check: () => void,
  workspace?: string,
) {
  let state = await read(client, repository);
  let error: string | undefined;

  if (version !== undefined && state.version !== version) {
    error =
      "Codex configuration changed. Review the current status and try again.";
  } else if (version === undefined && state.effective === "untrusted") {
    // An inline offer cannot replace another session's decision.
    error =
      "This folder is marked untrusted. Change its trust in Manage projects.";
  } else if (version !== undefined || !state.effective) {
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

  if (
    !error &&
    workspace &&
    workspace !== repository &&
    (await read(client, workspace)).effective !== "trusted"
  ) {
    error =
      "The project is trusted, but this task's worktree is not. Project settings are still off for this task.";
  }

  return { folder_trust: state, error };
}

type WithClient = <T>(
  operation: (client: Client) => Promise<T>,
  cwd: string,
) => Promise<T>;

export function codexFolderTrust(
  connect: WithClient,
): ProviderFolderTrust & Pick<ProviderProjectSettings, "inspect"> {
  const listeners = new Set<() => void>();

  async function save(
    decision: TrustChange,
    check: () => void,
    workspace?: string,
  ) {
    const started = performance.now();
    let outcome = "failed";

    try {
      const result = await connect(
        (client) => write(client, decision, check, workspace),
        workspace ?? decision.repository,
      );

      outcome = result.error ? "needs_review" : "verified";

      return result;
    } finally {
      for (const changed of listeners) changed();

      logEvent(
        outcome === "verified" ? "info" : "warn",
        decision.version === undefined
          ? "codex.task_folder_trust"
          : "codex.folder_trust_write",
        {
          choice: decision.choice,
          outcome,
          duration_ms: performance.now() - started,
        },
      );
    }
  }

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
    trustTask: (task, check) =>
      save(
        { repository: task.repository, choice: "trusted" },
        check,
        task.workspace,
      ),
    trustedOptions(task, providerSettings) {
      if (!codexSettings.parse(providerSettings).project_config) {
        throw new Error("Load project settings is off in Codex settings.");
      }

      return {
        codex: {
          ...task.provider_options?.codex,
          project_config: true,
          project_trust_from_turn: task.turn + 1,
        },
      };
    },
    async prepare(task, interaction, check) {
      const options = storedOptions.parse(task.provider_options?.codex);

      const decision =
        typeof interaction === "object" ? interaction : undefined;

      if (!options.project_config) {
        if (decision) {
          throw new Error(
            "Load project settings was turned off. Start again to run with project settings disabled.",
          );
        }

        return;
      }

      if (decision && task.repository !== decision.repository) {
        throw new Error("The project changed. Reopen the trust prompt.");
      }

      const result: TrustPrompt = decision
        ? await this.write(decision, check)
        : { folder_trust: await this.read(task.repository) };

      const { effective } = result.folder_trust;
      if (result.error || (interaction === true && !effective)) return result;

      if (effective !== "trusted") {
        if (!interaction && effective === null) {
          task.folder_trust_pending = true;
        }

        task.provider_options = {
          codex: { ...options, project_config: false },
        };
      }

      return undefined;
    },
  };
}
