import { existsSync, readFileSync } from "node:fs";
import { join, resolve } from "node:path";
import { setTimeout as delay } from "node:timers/promises";

import { dataDirectory, setting } from "./environment.ts";
import { challengeHeader, newChallenge, provesToken } from "./health-proof.ts";
import {
  handoff,
  launcherEnv,
  serviceIdentity,
  type RunningService,
} from "./identity.ts";
import { rotateStartupLog } from "./log-rotation.ts";
import { freeLoopbackPort, PortInUseError } from "./port.ts";
import { ensureDataDirectory } from "./private-storage.ts";
import { isProcessRunning } from "./process-info.ts";
import { defaultPort } from "./runtime.ts";
import { postServiceApi, type ServiceConnection } from "./service-client.ts";
import { startService } from "./service-process.ts";
import { adminTokenPath, storedToken } from "./token.ts";

/** A service that is starting or stopping, which the launcher waits for. */
class ServiceTransitionError extends Error {}

/** The service runs in this WSL distro for other apps than this launcher's. */
class OtherHostError extends Error {}

/** How long to wait for a replaced service that can't serve this launcher to exit. */
const replacementTimeout = 11 * 60 * 1000;

/** How many services one connection attempt may start, when earlier ones exit. */
const maxLaunches = 3;

function refused(error: unknown) {
  return (
    (error as { cause?: { code?: string } }).cause?.code === "ECONNREFUSED"
  );
}

/**
 * A stopping service can reset a connection while its socket closes, so a
 * dropped connection never proves the port is foreign.
 */
function dropped(error: unknown) {
  const code = (error as { cause?: { code?: string } }).cause?.code;

  return code === "ECONNRESET" || code === "UND_ERR_SOCKET";
}

/** A busy service can miss the probe timeout, so a timeout never proves the port is foreign. */
function timedOut(error: unknown) {
  return (error as { name?: string }).name === "TimeoutError";
}

function loopbackUrl(origin: string) {
  const url = new URL(origin);

  if (
    url.protocol !== "http:" ||
    !["127.0.0.1", "localhost", "[::1]"].includes(url.hostname) ||
    url.username ||
    url.password ||
    url.pathname !== "/" ||
    url.search ||
    url.hash
  ) {
    throw new Error(
      "Local stdio proxy requires a plain loopback HTTP service origin",
    );
  }

  return url;
}

export async function connectService(): Promise<ServiceConnection> {
  const data = dataDirectory();
  const explicit = setting("URL");
  const configuredOrigin = setting("ORIGIN");

  // A chosen address is never moved. The discovered or default one moves
  // off a port another program holds.
  const pinned = Boolean(explicit || process.env.PORT || configuredOrigin);

  const readMetadata = () =>
    JSON.parse(readFileSync(join(data, "service.json"), "utf8"));

  let discoveredOrigin =
    explicit ??
    configuredOrigin ??
    `http://127.0.0.1:${process.env.PORT ?? defaultPort}`;

  if (!pinned) {
    try {
      discoveredOrigin = readMetadata().origin;
    } catch {}
  }

  let url = loopbackUrl(discoveredOrigin);

  /** Something other than this data directory's service answers on the port. */
  const foreign = (cause?: unknown) =>
    new PortInUseError(Number(url.port || 80), { cause });

  /** The metadata of the service at this origin, or undefined without any. */
  const ownMetadata = () => {
    try {
      const metadata = readMetadata();

      return new URL(metadata.origin).origin === url.origin
        ? metadata
        : undefined;
    } catch {
      return undefined;
    }
  };

  /** Throws when a service in WSL works for other apps. */
  const refuseOtherHost = (windowsData?: string) => {
    if (windowsData === serviceIdentity().windowsData) return;

    throw new OtherHostError(
      `The plugin is already running in this WSL distro for apps on ${windowsData ? `Windows that keep their data in ${windowsData}` : "Linux"}. Close Codex and Claude Code there, then try again.`,
    );
  };

  const probe = async () => {
    const { origin } = url;
    // The service must prove it holds the token before a request carries it.
    const challenge = newChallenge();
    const signal = AbortSignal.timeout(1000);
    let response: Response;

    try {
      response = await fetch(`${origin}/health`, {
        headers: { [challengeHeader]: challenge },
        signal,
        redirect: "error",
      });
    } catch (error) {
      if (refused(error) || timedOut(error)) throw error;

      if (dropped(error)) {
        throw new ServiceTransitionError("The service dropped the connection", {
          cause: error,
        });
      }

      throw foreign(error);
    }

    const health = await response.json().catch((error: unknown) => {
      // A slow body is no more evidence of a foreign listener than slow headers.
      signal.throwIfAborted();
      throw foreign(error);
    });

    if (health?.service !== "subagent-platform") throw foreign();

    // A service creates its token before it listens, so without one here this
    // is another data directory's service.
    const token = setting("TOKEN") ?? storedToken(adminTokenPath(data));

    if (!token || !provesToken(token, challenge, health.proof)) {
      throw foreign();
    }

    const metadata = ownMetadata();
    refuseOtherHost(metadata?.windowsData);

    if (
      ["starting", "stopping"].includes(health.status) &&
      response.status === 503
    ) {
      throw new ServiceTransitionError(`The service is ${health.status}`);
    }

    if (!response.ok) {
      throw new Error(
        `The Subagent Platform service at ${origin} reported ${response.status}; inspect ${join(data, "service.log")}`,
      );
    }

    const found = { origin, token };

    const auth = await postServiceApi(
      found,
      "tools/list_projects",
      {},
      { timeout: 1000 },
    );

    if (!auth.ok) {
      throw new Error(
        "Service token or protocol mismatch; inspect data/URL overrides",
      );
    }

    return { found, health, metadata };
  };

  /** Waits for the service with this process ID to leave the origin. */
  const waitForExit = async (pid?: number) => {
    const { origin } = url;
    const deadline = Date.now() + replacementTimeout;

    while (Date.now() < deadline) {
      // Another launcher's replacement can take the port between two checks.
      const latest = ownMetadata()?.pid;
      if (pid && latest && latest !== pid) return;

      try {
        await fetch(`${origin}/health`, {
          signal: AbortSignal.timeout(1000),
          redirect: "error",
        });
      } catch (error) {
        if (refused(error)) return;
      }

      await delay(500);
    }

    throw new Error(
      `The previous Subagent Platform service at ${origin} did not exit after finishing its turns. Inspect ${join(data, "service.log")}.`,
    );
  };

  /** Whether no live process holds the service lease on the data directory. */
  const leaseReleased = () => {
    try {
      return !isProcessRunning(
        Number(readFileSync(join(data, "service.pid"), "utf8")),
      );
    } catch {
      return true;
    }
  };

  /**
   * Moves to a free port when another program holds this one and no service
   * owns the data directory. The new service records its origin in
   * service.json, where later launchers find it.
   */
  const relocate = async (error: unknown) => {
    if (pinned || !(error instanceof PortInUseError) || !leaseReleased()) {
      return false;
    }

    url = new URL(
      `http://127.0.0.1:${await freeLoopbackPort(defaultPort, Number(url.port))}`,
    );

    return true;
  };

  let needsLaunch = false;

  try {
    const { found, health, metadata } = await probe();

    const root = metadata?.installRoot;

    const running: RunningService = {
      version: health.version,
      apiVersion: health.apiVersion,
      // An explicit URL names a service to use, never one to replace.
      launcher: explicit ? "foreground" : health.launcher,
      installed: !root || existsSync(root),
    };

    const decision = handoff(running, serviceIdentity(), found.origin);

    if (decision.action === "refuse") throw new Error(decision.message);

    if (decision.action === "use") return found;

    // An older or uninstalled plugin service hands over once its turns end.
    const drain = await postServiceApi(
      found,
      "service/drain",
      {},
      { timeout: 5000 },
    );

    if (!drain.ok) {
      throw new Error(
        `The previous Subagent Platform service at ${found.origin} refused to hand over (${drain.status}); stop it and try again.`,
      );
    }

    // An idle service closes its listener immediately after answering the drain.
    if (decision.forward && (await drain.json()).running > 0) {
      return { ...found, draining: () => waitForExit(metadata?.pid) };
    }

    await waitForExit(metadata?.pid);
    needsLaunch = true;
  } catch (error) {
    // Only a refused connection, or a port another program holds, authorizes
    // starting a process. Never replace a live service. The loop below waits
    // for one starting or stopping.
    if (!pinned && error instanceof PortInUseError) {
      // A concurrent service can hold the lease before publishing its new
      // origin. Wait for discovery below when another process owns the lease.
      needsLaunch = await relocate(error);
    } else if (!(error instanceof ServiceTransitionError)) {
      if (explicit || !refused(error)) {
        throw error;
      }

      needsLaunch = true;
    }
  }

  let spawnError: Error | undefined;
  let launches = 0;
  /** Whether the last service this launcher started has exited. */
  let lastExited = () => false;

  const launch = () => {
    launches++;
    ensureDataDirectory(data);
    rotateStartupLog(join(data, "service.log"), leaseReleased);
    const allowedRoots = setting("ALLOWED_ROOTS");

    lastExited = startService(
      {
        data,
        env: {
          ...process.env,
          SUBAGENT_PLATFORM_DATA: data,
          ...(allowedRoots
            ? {
                SUBAGENT_PLATFORM_ALLOWED_ROOTS: JSON.stringify(
                  JSON.parse(allowedRoots).map((root: string) => resolve(root)),
                ),
              }
            : {}),
          PORT: url.port || "80",
          SUBAGENT_PLATFORM_ORIGIN: url.origin,
          [launcherEnv]: "stdio",
        },
      },
      (error) => {
        spawnError = error;
      },
    );
  };

  if (needsLaunch) launch();

  // Concurrent launchers may spawn losers: the service lease alone owns recovery and workers.
  const deadline = Date.now() + 15000;
  let last: unknown;

  while (Date.now() < deadline) {
    if (spawnError) throw spawnError;
    await delay(100);

    if (!pinned) {
      try {
        const nextOrigin = readMetadata().origin;

        // A concurrent launch can win the lease on another port. Follow its
        // new metadata without restoring the stale origin we relocated from.
        if (nextOrigin !== discoveredOrigin) {
          url = loopbackUrl(nextOrigin);
          discoveredOrigin = nextOrigin;
        }
      } catch {}
    }

    try {
      return (await probe()).found;
    } catch (e) {
      if (e instanceof OtherHostError) throw e;
      last = e;

      // Nothing listens and no service this launcher started is coming up:
      // a stopping service held the lease (a handover or shutdown), so the
      // last launch exited. Start again once that service has let go.
      if (
        !explicit &&
        (launches === 0 || lastExited()) &&
        launches < maxLaunches &&
        leaseReleased() &&
        // Another program can take the port before the service binds it.
        (refused(e) || (await relocate(e)))
      ) {
        launch();
      }
    }
  }

  throw new Error(
    `Service startup failed. Inspect ${join(data, "service.log")}: ${String(last)}`,
  );
}
