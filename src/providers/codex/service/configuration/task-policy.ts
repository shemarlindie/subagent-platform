import {
  approvalDecider,
  nativeInputPolicy,
  type ProviderTaskPolicy,
} from "../../../../core/service/features/providers/task-policy.ts";
import { optionsForProvider } from "../../../../core/shared/providers/options.ts";
import { readOnlyRole } from "../../../../core/shared/tasks/model.ts";
import {
  codexSettings,
  permissionProfiles,
  startOptions,
  storedOptions,
} from "../../shared/settings.ts";
import { commandRefusal } from "../runtime/commands.ts";

export const codexTaskPolicy = {
  ...nativeInputPolicy,
  commandRefusal,
  prepareStart(context) {
    const { input, defaults, authority } = context;

    if (input.approval_mode !== undefined) {
      throw new Error("Codex uses permission_profile and approval_decider.");
    }

    const saved = codexSettings.parse(defaults.providers.codex);

    const requested = startOptions.parse(
      optionsForProvider(input.provider_options, "codex"),
    );

    const mode = requested.permission_profile;

    const inherited = readOnlyRole(input.worker_profile)
      ? "read-only"
      : saved.permission_profile;

    const profile = !mode || mode === "inherit" ? inherited : mode;

    if (
      authority !== "user" &&
      permissionProfiles.indexOf(profile) >
        permissionProfiles.indexOf(saved.permission_profile)
    ) {
      throw new Error(
        "Only the user can broaden the Codex permission profile.",
      );
    }

    return {
      provider_options: {
        codex: {
          ...saved,
          permission_profile: profile,
          approval_decider: approvalDecider(
            context,
            requested.approval_decider,
          ),
        },
      },
    };
  },
  parentMayApprove: (task) =>
    storedOptions.parse(task.provider_options?.codex).approval_decider ===
    "parent_agent",
} satisfies ProviderTaskPolicy;
