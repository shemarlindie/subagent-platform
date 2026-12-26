import { mkdirSync } from "node:fs";
import { join } from "node:path";

import { providerAbout } from "../../../core/service/features/providers/about.ts";
import type { CheckOptions } from "../../../core/service/features/providers/cached-read.ts";
import type { ProviderProjectSettings } from "../../../core/service/features/providers/project-settings.ts";
import type { ProviderRegistration } from "../../../core/service/features/providers/registration.ts";
import { setting } from "../../../core/service/platform/service/environment.ts";
import type { ProviderMetadata } from "../../../core/shared/providers/metadata.ts";
import type { SharedSettings } from "../../../core/shared/settings/settings-schema.ts";
import { taskFolder, type Task } from "../../../core/shared/tasks/model.ts";
import { codexDefinition } from "../shared/definition.ts";
import {
  codexSettings,
  loadProjectSettings,
  storedOptions,
} from "../shared/settings.ts";
import { CodexDiscovery } from "./configuration/discovery.ts";
import { qualified } from "./configuration/executable.ts";
import { codexFolderTrust } from "./configuration/folder-trust.ts";
import { launchSettings } from "./configuration/launch-settings.ts";
import { projectTrust } from "./configuration/project-trust.ts";
import { CodexSandboxCheck } from "./configuration/sandbox-check.ts";
import { CodexSandboxSetup } from "./configuration/sandbox-setup.ts";
import { codexUpgradeInfo } from "./configuration/upgrade.ts";
import { CodexProvider } from "./runtime/provider.ts";

export const codexRegistration = {
  id: codexDefinition.id,
  create(_store, data) {
    const serviceFolder = join(data, "codex-workers");
    mkdirSync(serviceFolder, { recursive: true, mode: 0o700 });
    const discovery = new CodexDiscovery(serviceFolder);
    const sandbox = new CodexSandboxCheck(serviceFolder, discovery);

    const folderTrust = codexFolderTrust((read, cwd) =>
      discovery.withConfigClient(read, cwd),
    );

    folderTrust.watch(discovery.clearModels);

    const provider = new CodexProvider({
      serviceFolder,
      fullEvents: setting("FULL_EVENTS") === "1",
      sessionLaunch: () => discovery.localLaunch(),
      async settings(task, retryFailed) {
        const cwd = taskFolder(task);
        const { path, home } = await discovery.ready({ retryFailed }, cwd);

        if (task.project_scope?.home && task.project_scope.home !== home) {
          throw new Error("The Codex home changed. Review the project again.");
        }

        const options = storedOptions.parse(task.provider_options?.codex);

        const launch = launchSettings(path, process.env, options.integrations);

        const projectConfig = loadProjectSettings(options, task.turn);
        launch.args.push(...projectTrust(task.repository, cwd, projectConfig));

        const model =
          task.model && task.model !== "default"
            ? task.model
            : (await discovery.models(false, cwd, projectConfig)).find(
                (choice) => choice.value === "default",
              )?.resolvedModel;

        if (!model) throw new Error("Choose a Codex model in task settings.");

        return {
          ...launch,
          discoveryHome: home,
          model,
        };
      },
    });

    const metadata: ProviderMetadata = codexDefinition.metadata;

    const worker = Object.assign(provider, {
      metadata,
      async updateMetadata(refresh: boolean) {
        worker.metadata = await sandbox.metadata(refresh);
      },
      sandboxSetup: new CodexSandboxSetup(
        serviceFolder,
        () => discovery.localLaunch(),
        async (): Promise<void> => {
          // A check that began before setup ended would miss it, so let it settle.
          await worker.updateMetadata(false);
          await worker.updateMetadata(true);
        },
      ),
      folderTrust,
      projectSettings: {
        inspect: folderTrust.inspect,
        installation: (refresh) => discovery.installation({ refresh }),
        discovery(defaults, scope) {
          const codex = {
            ...codexSettings.parse(defaults.providers.codex),
            project_config: scope.settings,
          };

          return { ...defaults, providers: { ...defaults.providers, codex } };
        },
        apply(task, scope) {
          const options = storedOptions.parse(task.provider_options?.codex);
          options.project_config = scope.settings;

          options.restricted_skills =
            !scope.settings && scope.skills ? true : undefined;

          options.integrations = scope.servers;
          delete options.project_trust_from_turn;
          task.provider_options = { codex: options };
        },
        clear() {
          discovery.clearModels();
          provider.clearCommands();
        },
      } satisfies ProviderProjectSettings,
      planUsage: discovery.planUsage,
      readiness: async (options?: CheckOptions, repository?: string) =>
        (await discovery.read(options, repository)).readiness,
      policy: async (_settings?: SharedSettings, repository?: string) =>
        (await discovery.read({}, repository)).policy,
      models: (
        settings?: SharedSettings,
        repository?: string,
        refresh?: boolean,
      ) =>
        discovery.models(
          refresh,
          repository,
          codexSettings.parse(settings?.providers.codex).project_config,
        ),
      taskModels(task: Task) {
        const options = storedOptions.parse(task.provider_options?.codex);
        const turn = task.turn + 1;

        return discovery.models(
          false,
          taskFolder(task),
          loadProjectSettings(options, turn),
        );
      },
      about: async (refresh: boolean) => {
        const readiness = await discovery.installation({ refresh });

        return providerAbout(
          {
            id: codexDefinition.id,
            metadata: codexDefinition.metadata,
            recommended: qualified,
            updateUrl: "https://learn.chatgpt.com/docs/codex/cli",
            upgrade: codexUpgradeInfo,
          },
          readiness,
          refresh,
        );
      },
    });

    return worker;
  },
} satisfies ProviderRegistration;
