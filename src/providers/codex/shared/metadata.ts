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

/** Codex's Windows sandbox setup modes, in the order its desktop app tries them. */
export const sandboxModes = ["elevated", "unelevated"] as const;

export type SandboxMode = (typeof sandboxModes)[number];

/** For a Windows worker where Codex reports no sandbox. Policy can limit the setup modes. */
export const codexMetadataWithoutSandbox = (
  allowed: readonly SandboxMode[] = sandboxModes,
) =>
  ({
    ...codexMetadata,
    nativePermissions: {
      ...codexMetadata.nativePermissions,
      warning:
        "Codex has no sandbox set up on this PC. Except with Full access, every command needs approval and approved commands run without a sandbox. Read only can't run commands.",
      warningExcept: ["full-access"],
      sandboxSetup: allowed.map((value, index) => ({
        value,
        label:
          index === 0
            ? "Set up sandbox"
            : "Continue without administrator access",
        ...(value === "unelevated" && {
          help: "Without administrator access, the sandbox can't fully block internet access.",
        }),
      })),
    },
  }) satisfies ProviderMetadata;
