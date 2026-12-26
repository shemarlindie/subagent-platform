import { tmpdir } from "node:os";

import type { query } from "@anthropic-ai/claude-agent-sdk";

import { CachedRead } from "../../../../core/service/features/providers/cached-read.ts";
import type { ProviderMetadata } from "../../../../core/shared/providers/metadata.ts";
import {
  claudeMetadata,
  claudeMetadataWithoutSandbox,
} from "../../shared/metadata.ts";
import type { ClaudeCli } from "../configuration/executable.ts";
import { withReadSession } from "./session-reads.ts";

/**
 * Checks whether the installed Claude Code can sandbox Bash on this worker.
 * Each result lasts five minutes, as installing a dependency can change it.
 */
export class ClaudeSandboxCheck {
  private unavailable = new CachedRead<boolean>({
    failureEvent: "provider.sandbox_check_failed",
  });

  constructor(
    private launch: typeof query,
    private cli: Pick<ClaudeCli, "status">,
  ) {}

  /**
   * The provider's metadata, with the sandbox switch off only when Claude Code
   * reports it can't run. An unknown result leaves the switch usable, as
   * Claude Code enforces a required sandbox when a task starts.
   */
  async metadata(refresh: boolean): Promise<ProviderMetadata> {
    const { ready, details } = await this.cli.status();
    const { executable, version } = details;
    if (!ready || !executable) return claudeMetadata;

    const unavailable = await this.unavailable
      .get(() => this.read(executable), { refresh }, [executable, version])
      .catch(() => false);

    return unavailable ? claudeMetadataWithoutSandbox : claudeMetadata;
  }

  /** Requires a sandbox in a session without a prompt, so no model runs. */
  private read(executable: string) {
    return withReadSession(
      this.launch,
      false,
      {
        pathToClaudeCodeExecutable: executable,
        cwd: tmpdir(),
        sandbox: { enabled: true, failIfUnavailable: true },
      },
      async (session, endInput) => {
        endInput();

        for await (const message of session) {
          if (message.type === "result") {
            return (
              "startup_failure_reason" in message &&
              message.startup_failure_reason === "sandbox_required_unavailable"
            );
          }
        }

        return false;
      },
    );
  }
}
