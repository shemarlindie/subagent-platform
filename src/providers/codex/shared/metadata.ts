import type { ProviderMetadata } from "../../../core/shared/providers/metadata.ts";
import {
  permissionHelp,
  profileChoices,
  readOnlyHelp,
  settingRow,
} from "./settings.ts";

const profile = settingRow("permission_profile");

export const codexMetadata = {
  displayName: "Codex",
  searchKeywords: ["codex", "openai", "chatgpt"],
  cliName: "Codex",
  signInCommand: "codex login",
  nativePermissions: {
    permissionOption: "permission_profile",
    permissionSetting: profile.path,
    readOnlyMode: "read-only",
    requiredReadOnlyModeHelp: readOnlyHelp,
    approvalDeciderOption: "approval_decider",
    options: [
      { value: "inherit", label: "Use extension setting" },
      ...profileChoices,
    ],
    formTitle: profile.label,
    help: permissionHelp,
    approvalDecider: true,
    approvalDeciderHelp: "Human-only requests always go to you.",
  },
} satisfies ProviderMetadata;

/** For a Windows worker where Codex reports that no sandbox is configured. */
export const codexMetadataWithoutSandbox = {
  ...codexMetadata,
  nativePermissions: {
    ...codexMetadata.nativePermissions,
    warning:
      "Codex has no sandbox set up on this PC. Except with Full access, every command needs approval and approved commands run without a sandbox. Read only can't run commands. To set up a sandbox, run codex in a terminal.",
  },
} satisfies ProviderMetadata;
