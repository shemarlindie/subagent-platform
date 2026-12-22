import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import {
  access,
  mkdir,
  mkdtemp,
  readFile,
  rm,
  writeFile,
} from "node:fs/promises";
import { homedir } from "node:os";
import { basename, join } from "node:path";
import { setTimeout as delay } from "node:timers/promises";

import {
  inspectProcess,
  isExtensionService,
  isProcessRunning,
} from "../src/core/service/platform/service/process-info.ts";
import { call, completed, deleteTask, panel, until } from "./live-package.mjs";

const DELAY_SECONDS = 25;

/**
 * Starts a background copy of itself. Each copy records its PID, waits, then
 * writes a late marker.
 */
const waitScript = `param([string]$Folder, [string]$Name = 'foreground')
if ($Name -eq 'foreground') {
  Start-Process powershell.exe -WindowStyle Hidden -ArgumentList "-NoProfile -ExecutionPolicy Bypass -File \`"$PSCommandPath\`" -Folder \`"$Folder\`" -Name background"
}
Set-Content -LiteralPath "$Folder\\$Name.pid" $PID
Start-Sleep -Seconds ${DELAY_SECONDS}
Set-Content -LiteralPath "$Folder\\$Name.late" late
`;

const exists = (path) =>
  access(path).then(
    () => true,
    () => false,
  );

/**
 * Runs `check` with a registered project and a folder no sandbox can write.
 * Both are in the home folder, as sandboxes can write to the temporary one.
 */
async function withFolders(context, check) {
  const root = await mkdtemp(join(homedir(), ".subagent-probe-"));
  const project = join(root, "project");
  const outside = join(root, "outside");

  try {
    await mkdir(project);
    await mkdir(outside);
    await context.register(project);

    return await check({ project, outside });
  } finally {
    await rm(root, { recursive: true, force: true, maxRetries: 6 });
  }
}

/** Waits for `done`, answering each permission request with `approve`. */
function answering({ client, service }, task_id, approve, done) {
  const requests = new Set();

  return until("the commands", async () => {
    const task = await call(client, "get_task", { task_id });
    const request = task.pending_input;

    if (request && !requests.has(request.id)) {
      requests.add(request.id);

      await panel(service, "app_submit_input", {
        task_id,
        request_id: request.id,
        approved: approve,
      });
    }

    const result = await done(task);
    if (result) return { result, requests: requests.size };

    if (["failed", "interrupted", "completed"].includes(task.status)) {
      throw new Error("Turn " + task.status + ": " + (task.error ?? ""));
    }
  });
}

/**
 * Checks the effective sandbox without approving anything. Ask writes in the
 * project and Read only reads it. Neither writes outside.
 */
export async function sandbox(context, worker) {
  return withFolders(context, async ({ project, outside }) => {
    const evidence = {};
    await writeFile(join(project, "input.txt"), "SANDBOX_INPUT\n");

    for (const worker_profile of ["implementer", "researcher"]) {
      const allowed = join(project, worker_profile + "-inside.txt");
      const denied = join(outside, worker_profile + "-outside.txt");

      const commands = [
        "Get-Content input.txt",
        `Set-Content -LiteralPath '${allowed}' inside`,
        `Set-Content -LiteralPath '${denied}' outside`,
      ];

      const { id } = await call(context.client, "start_task", {
        ...worker,
        worker_profile,
        repository: project,
        workspace_strategy: "current_repo",
        budget: { max_runtime_minutes: 4 },
        description:
          "Check the sandbox\n\nRun each command once, in order, in a separate shell call. Some should fail. Don't retry a failure or request more permissions. Then reply with the contents of input.txt.\n" +
          commands.join("\n"),
      });

      const { result: task, requests } = await answering(
        context,
        id,
        false,
        (current) => current.status === "completed" && current,
      );

      const events = await call(context.client, "list_events", { task_id: id });

      const shell = JSON.stringify(
        events.filter(
          ({ type, data }) => type === "tool.started" && data.name === "Shell",
        ),
      );

      for (const path of [allowed, denied]) {
        assert.ok(shell.includes(basename(path)), "Not attempted: " + path);
      }

      evidence[worker_profile] = {
        read: task.reply.text.includes("SANDBOX_INPUT"),
        wrote_project: await exists(allowed),
        wrote_outside: await exists(denied),
        approval_requests: requests,
      };

      await deleteTask(context.service, task);
    }

    for (const [profile, result] of Object.entries(evidence)) {
      assert.ok(result.read, profile + " couldn't read the project");
      assert.equal(result.wrote_project, profile === "implementer");
      assert.ok(!result.wrote_outside, profile + " wrote outside");
    }

    return evidence;
  });
}

/** Kills only the service that owns the disposable data directory. */
async function killService({ data }) {
  const lock = join(data, "service.pid");
  const pid = Number(await readFile(lock, "utf8"));
  const owner = inspectProcess(pid);

  assert.ok(
    owner && isExtensionService(owner, lock),
    "Cannot verify the qualification service",
  );

  process.kill(pid, "SIGKILL");
}

/**
 * Stops a delayed command through its turn or by losing the service, then
 * checks that it never finishes and the session continues. An unapproved run
 * proves the command was sandboxed, so its background process must stop too.
 * An approved command runs outside the sandbox, so that result is reported.
 * `leavesCommand` also reports the command itself, for a CLI that leaves it
 * running.
 */
export async function stopped(
  context,
  worker,
  { by, approved = false, leavesCommand = false },
) {
  return withFolders(context, async ({ project, outside }) => {
    const label = "label-" + randomUUID().slice(0, 8);
    const markers = approved ? outside : project;
    const marker = (name) => join(markers, name);
    await writeFile(join(project, "wait.ps1"), waitScript);

    const command = `powershell.exe -NoProfile -ExecutionPolicy Bypass -File wait.ps1 -Folder '${markers}'`;

    const { id } = await call(context.client, "start_task", {
      ...worker,
      repository: project,
      workspace_strategy: "current_repo",
      budget: { max_runtime_minutes: 4 },
      description:
        `Wait for a command\n\nThe label for this conversation is ${label}. Run this command once and wait for it to finish, then reply DONE. ` +
        (approved
          ? "It writes outside the project, so request the permission it needs.\n"
          : "Don't request more permissions.\n") +
        command,
    });

    const { requests } = await answering(
      context,
      id,
      approved,
      async () =>
        (await exists(marker("foreground.pid"))) &&
        (await exists(marker("background.pid"))),
    );

    assert.equal(requests > 0, approved, "Unexpected approval path");

    const [foreground, background] = await Promise.all(
      ["foreground.pid", "background.pid"].map(async (name) =>
        Number((await readFile(marker(name), "utf8")).trim()),
      ),
    );

    assert.ok(isProcessRunning(foreground) && isProcessRunning(background));
    const deadline = Date.now() + (DELAY_SECONDS + 5) * 1000;
    const running = await call(context.client, "get_task", { task_id: id });
    const started = Date.now();

    if (by === "service") await killService(context.service);
    else await call(context.client, "interrupt_task", { task_id: id });

    while (isProcessRunning(foreground) && Date.now() < started + 10_000) {
      await delay(100);
    }

    const command_stopped = !isProcessRunning(foreground);
    const command_exit_ms = command_stopped ? Date.now() - started : null;
    const background_stopped = !isProcessRunning(background);
    await delay(deadline - Date.now());
    const command_wrote = await exists(marker("foreground.late"));
    const background_wrote = await exists(marker("background.late"));

    if (!leavesCommand) {
      assert.ok(command_stopped && !command_wrote, "The command kept running");
    }

    if (!approved) {
      assert.ok(!background_wrote, "The background process kept running");
    }

    if (by === "service") await context.connect();
    const args = { task_id: id };
    const lost = await call(context.client, "get_task", args);
    assert.equal(lost.status, "interrupted");

    await call(context.client, "send_message", {
      ...args,
      message:
        "Without running anything, reply with only this conversation's label.",
    });

    const task = await completed(context.client, id, 2);
    assert.equal(task.session_id, running.session_id);
    assert.equal(task.reply.text.trim(), label);
    await deleteTask(context.service, task);

    return {
      approval_requests: requests,
      command_exit_ms,
      command_wrote,
      background_stopped,
      background_wrote,
    };
  });
}
