import { spawn, type ChildProcessByStdio } from "node:child_process";
import { once } from "node:events";
import { stat } from "node:fs/promises";
import type { Readable, Writable } from "node:stream";

import { within } from "../../../../core/service/platform/timeout.ts";
import { AppServerClient, ConnectionLost } from "./app-server-client.ts";

export class CodexStartupError extends Error {}

export interface LaunchSettings {
  executable: string;
  args: string[];
  env: NodeJS.ProcessEnv;
  /** Physical home already checked for this launch, if any. */
  discoveryHome?: string;
}

/**
 * One `codex app-server` child that speaks to the service over stdio. It exits
 * when its input closes, so it never outlives the service.
 */
export class TaskServer {
  private constructor(
    private child: ChildProcessByStdio<Writable, Readable, null>,
    private pendingLaunch: string | undefined,
    private discoveryHome?: string,
  ) {}

  static async start(settings: LaunchSettings, workspace: string) {
    const hint = settings.env.CODEX_HOME
      ? `Check CODEX_HOME (${settings.env.CODEX_HOME}) and the CLI configuration. Launch folder: ${workspace}.`
      : `Check the CLI configuration. Launch folder: ${workspace}.`;

    // Codex reports failures through the protocol, so stderr is discarded.
    const child = spawn(settings.executable, ["app-server", ...settings.args], {
      cwd: workspace,
      windowsHide: true,
      env: settings.env,
      stdio: ["pipe", "pipe", "ignore"],
    });

    try {
      await once(child, "spawn");

      return new TaskServer(child, hint, settings.discoveryHome);
    } catch (error) {
      if (
        ["ENOENT", "ENOTDIR"].includes(
          (error as NodeJS.ErrnoException).code ?? "",
        ) &&
        !(await stat(workspace).catch(() => undefined))?.isDirectory()
      ) {
        throw new CodexStartupError(
          `The Codex launch folder is missing or unavailable: ${workspace}`,
          { cause: error },
        );
      }

      throw error;
    }
  }

  /** Initializes the server. A server that exits first failed to start. */
  async connect() {
    const { child } = this;

    try {
      const client = await AppServerClient.connect(child.stdin, child.stdout);
      this.pendingLaunch = undefined;

      // A symlink can move between discovery and launching this server.
      if (this.discoveryHome && client.home !== this.discoveryHome) {
        throw new Error("The Codex home changed during discovery. Retry.");
      }

      return client;
    } catch (error) {
      if (error instanceof ConnectionLost) {
        throw new CodexStartupError(
          "Codex exited before its app server started. " + this.pendingLaunch,
          { cause: error },
        );
      }

      throw error;
    }
  }

  /**
   * Stops the server and waits for a clean exit, which ends its
   * commands. One that doesn't exit in time is killed. Throws unless the
   * server exited cleanly. A server that never started has no work to end.
   */
  async retire() {
    const { child } = this;

    if (this.pendingLaunch !== undefined) {
      child.kill("SIGKILL");

      return;
    }

    // On Windows SIGTERM forcibly kills the process and hides its exit code.
    const windows = process.platform === "win32";

    if (
      child.exitCode !== null ||
      child.signalCode !== null ||
      (!windows && !child.kill("SIGTERM"))
    ) {
      throw new Error("Codex exited before graceful shutdown.");
    }

    if (windows) child.stdin.end();

    try {
      const [code, signal] = await within(
        once(child, "exit"),
        "Codex did not exit after shutdown.",
      );

      if (code !== 0 && (windows || signal !== "SIGTERM")) {
        throw new Error("Codex exited unexpectedly during shutdown.");
      }
    } catch (error) {
      child.kill("SIGKILL");
      throw error;
    }
  }
}

/** Runs a read on a short-lived server started in `cwd`. */
export async function withTaskServer<T>(
  cwd: string,
  launch: LaunchSettings,
  read: (client: AppServerClient) => Promise<T>,
) {
  const server = await TaskServer.start(launch, cwd);

  try {
    return await read(await server.connect());
  } finally {
    await server.retire();
  }
}
