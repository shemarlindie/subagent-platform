import type { SandboxSetupStatus } from "../../../src/core/shared/providers/types.ts";
import { codexMetadataWithoutSandbox } from "../../../src/providers/codex/shared/metadata.ts";
import type { PreviewOptions } from "./tools.ts";

let done = false;

/** Codex's metadata while its sandbox is missing, until the fixture setup succeeds. */
export function previewSandboxMetadata({
  codexSandboxMissing,
}: Pick<PreviewOptions, "codexSandboxMissing">) {
  if (!codexSandboxMissing) done = false;

  return codexSandboxMissing && !done
    ? codexMetadataWithoutSandbox()
    : undefined;
}

/** Declines the administrator prompt, so the option without it can finish setup. */
export function previewSandboxSetup(option: unknown): SandboxSetupStatus {
  if (option === "elevated") {
    return {
      running: false,
      error:
        "orchestrator_helper_launch_canceled: ShellExecuteExW failed to launch setup helper: 1223",
    };
  }

  done = true;

  return { running: false };
}
