import assert from "node:assert/strict";
import { readFile, readlink, realpath } from "node:fs/promises";
import { join } from "node:path";

import { windowsPowerShell } from "../src/core/service/platform/service/environment.ts";
import {
  inspectProcess,
  isExtensionService,
} from "../src/core/service/platform/service/process-info.ts";
import { exec } from "./live-codex-package.mjs";

/** A process's working folder, or undefined once it exits. */
async function workingFolder(pid) {
  if (process.platform === "linux") {
    return readlink(`/proc/${pid}/cwd`).catch(() => undefined);
  }

  const { stdout } = await exec("lsof", [
    "-a",
    "-p",
    String(pid),
    "-d",
    "cwd",
    "-Fn",
  ]).catch(() => ({ stdout: "" }));

  return stdout
    .split("\n")
    .find((line) => line.startsWith("n"))
    ?.slice(1);
}

/**
 * The PID of a Codex app server the service runs in `folder`. A task's
 * server is the only one started in its worktree.
 */
export async function taskServer(service, folder) {
  const parent = Number(
    await readFile(join(service.data, "service.pid"), "utf8"),
  );

  if (process.platform === "win32") {
    // Windows does not report the working folder. The disposable service
    // runs one scenario at a time. Refuse an ambiguous or stale owner.
    const owner = inspectProcess(parent);

    assert.ok(
      owner && isExtensionService(owner, join(service.data, "service.pid")),
      "Cannot verify the qualification service",
    );

    const { stdout } = await exec(
      windowsPowerShell,
      [
        "-NoProfile",
        "-NonInteractive",
        "-Command",
        `Get-CimInstance Win32_Process -ErrorAction Stop -Filter "ParentProcessId = ${parent}" |
          Where-Object { $_.ExecutablePath -eq $env:QUALIFICATION_CODEX -and $_.CommandLine -match ' app-server( |$)' } |
          Select-Object -ExpandProperty ProcessId`,
      ],
      {
        env: { ...process.env, QUALIFICATION_CODEX: service.executable },
        windowsHide: true,
        timeout: 10000,
      },
    );

    if (!stdout.trim()) return;
    assert.match(stdout.trim(), /^\d+$/, "Expected one task server");

    return Number(stdout.trim());
  }

  const target = await realpath(folder);

  const { stdout } = await exec("ps", ["-ww", "-axo", "pid=,ppid=,args="], {
    maxBuffer: 16 * 1024 * 1024,
  });

  for (const line of stdout.split("\n")) {
    const [pid, ppid, ...args] = line.trim().split(/\s+/);

    if (
      Number(ppid) === parent &&
      args.includes("app-server") &&
      (await workingFolder(pid)) === target
    ) {
      return Number(pid);
    }
  }
}
