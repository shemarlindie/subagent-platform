import type { SandboxSetup } from "../../../core/shared/providers/sandbox-setup-contract.ts";
import type { SandboxSetupStatus } from "../../../core/shared/providers/types.ts";
import type { Snapshot, Worker } from "../../app/state/types.ts";
import { reloadSettings } from "../settings/panel-settings-actions.ts";

interface SandboxSetupContext {
  snapshot(): Snapshot;
  closed(): boolean;
  patch(patch: Partial<Snapshot>): void;
  tool<T>(name: string, args?: Record<string, unknown>): Promise<T>;
  readWorkers(): Promise<Worker[]>;
}

/** The setup buttons to show, which add the other options after a failure. */
export function setupButtons(
  { options }: SandboxSetup,
  status?: SandboxSetupStatus,
) {
  const [first] = options;
  if (!first) return [];
  if (status?.running) return [{ ...first, label: "Setting up sandbox…" }];

  return status?.error ? options : [first];
}

/** Runs the sandbox setup the user starts from a warning. */
export class SandboxSetupActions {
  constructor(private context: SandboxSetupContext) {}

  /**
   * Starts an option and follows it to its end. The service limits each wait.
   * Throws when the service can't be reached, as setup itself may not have failed.
   */
  async start(provider: string, option: string) {
    const { context } = this;
    if (context.snapshot().sandboxSetup[provider]?.running) return;
    let status: SandboxSetupStatus = { running: true };
    this.show(provider, status);

    try {
      status = await this.request({ provider, option });

      while (status.running && !context.closed()) {
        status = await this.request({ provider });
      }

      await Promise.all([
        context
          .readWorkers()
          .then((workers) => context.patch({ workers, workersLoaded: true })),
        reloadSettings(context),
      ]);
    } finally {
      this.show(provider, { ...status, running: false });
    }
  }

  private request(args: { provider: string; option?: string }) {
    return this.context.tool<SandboxSetupStatus>("app_set_up_sandbox", args);
  }

  private show(provider: string, status: SandboxSetupStatus) {
    const { sandboxSetup } = this.context.snapshot();

    this.context.patch({
      sandboxSetup: { ...sandboxSetup, [provider]: status },
    });
  }
}
