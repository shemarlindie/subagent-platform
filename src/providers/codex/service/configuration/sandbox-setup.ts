import { z } from "zod";

import type { ProviderSandboxSetup } from "../../../../core/service/features/providers/types.ts";
import { within } from "../../../../core/service/platform/timeout.ts";
import type { SandboxSetupStatus } from "../../../../core/shared/providers/types.ts";
import { sandboxModes, type SandboxMode } from "../../shared/metadata.ts";
import { withTaskServer, type LaunchSettings } from "../runtime/task-server.ts";

// Setup can wait on the Windows administrator prompt. Codex's desktop app allows as long.
const SETUP_TIMEOUT_MS = 20 * 60_000;

const completed = z.object({
  success: z.boolean(),
  error: z.string().nullish(),
});

/** Runs Codex's own Windows sandbox setup, which saves the mode in the user's Codex configuration. */
async function setUp(cwd: string, launch: LaunchSettings, mode: SandboxMode) {
  await withTaskServer(cwd, launch, async (client) => {
    const done = Promise.withResolvers<unknown>();

    client.onNotification = (method, params) => {
      if (method === "windowsSandbox/setupCompleted") done.resolve(params);
    };

    // Without a folder, setup gives the sandbox no project to write to.
    await client.request("windowsSandbox/setupStart", { mode });

    const { success, error } = completed.parse(
      await within(
        client.untilDisconnect(done.promise),
        "Codex didn't finish the sandbox setup in 20 minutes.",
        SETUP_TIMEOUT_MS,
      ),
    );

    if (!success) throw new Error(error || "Codex gave no reason.");
  });
}

/** Sets up Codex's Windows sandbox for the user, one run at a time. */
export class CodexSandboxSetup implements ProviderSandboxSetup {
  private active?: Promise<void>;
  private error?: string;

  constructor(
    private folder: string,
    private launch: () => Promise<LaunchSettings>,
    private refresh: () => Promise<void>,
  ) {}

  start(option: string) {
    const mode = z.enum(sandboxModes).parse(option);

    this.active ??= this.run(mode).finally(() => {
      this.active = undefined;
    });
  }

  async wait(ms: number): Promise<SandboxSetupStatus> {
    await within(this.active ?? Promise.resolve(), "", ms).catch(() => {});

    return {
      running: !!this.active,
      ...(!this.active && this.error && { error: this.error }),
    };
  }

  /** Keeps a failure for `wait`, and rechecks the sandbox either way. */
  private async run(mode: SandboxMode) {
    this.error = undefined;

    try {
      await setUp(this.folder, await this.launch(), mode);
    } catch (error) {
      this.error = error instanceof Error ? error.message : String(error);
    }

    await this.refresh();
  }
}
