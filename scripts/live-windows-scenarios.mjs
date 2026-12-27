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
import { join } from "node:path";
import { setTimeout as delay } from "node:timers/promises";

import { isProcessRunning } from "../src/core/service/platform/service/process-info.ts";
import { fixtureApproval } from "./live-claude-project.mjs";
import {
  call,
  completed,
  deleteTask,
  panel,
  servicePid,
  until,
} from "./live-package.mjs";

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

/** A shell command as the scenario wrote it, without Codex's PowerShell call. */
function shellCommand(command) {
  const text = (command ?? "").replaceAll("\\\\", "\\");

  const call =
    /^"[^"]+\\(?:powershell|pwsh)\.exe" (?:-NoProfile )?-Command (["'])(.*)\1$/s;

  return call.exec(text)?.[2] ?? text;
}

/** The tools each provider can name when it asks to run a command on Windows. */
const commandTools = {
  codex: ["Codex command"],
  claude: ["PowerShell", "Bash"],
};

/**
 * Whether a request asks only to run `command` in `cwd`. Claude Code doesn't
 * report a folder, and only Codex can ask for network access or permissions.
 */
function requestsOnly({ tool, input }, { provider, command, cwd }) {
  return (
    commandTools[provider].includes(tool) &&
    shellCommand(input.command) === command &&
    (input.cwd ?? cwd) === cwd &&
    !input.network &&
    !input.permissions
  );
}

/**
 * Waits for `done`, denying every permission request except the `expected`
 * one. When `expected` is set, any other request fails the scenario.
 */
function answering({ client, service }, task_id, expected, done) {
  const requests = new Set();

  return until("the commands", async () => {
    const task = await call(client, "get_task", { task_id });
    const request = task.pending_input;

    if (request && !requests.has(request.id)) {
      requests.add(request.id);
      const approved = !!expected && requestsOnly(request, expected);

      await panel(service, "app_submit_input", {
        task_id,
        request_id: request.id,
        approved,
      });

      assert.ok(
        approved || !expected,
        "Unexpected request: " + JSON.stringify([request.tool, request.input]),
      );
    }

    const result = await done(task);
    if (result) return { result, requests: requests.size };

    if (["failed", "interrupted", "completed"].includes(task.status)) {
      throw new Error("Turn " + task.status + ": " + (task.error ?? ""));
    }
  });
}

/** Requires that `command` ran, and that it succeeded or was denied access. */
function assertRan(events, command, allowed) {
  const runs = events.filter(
    ({ type, data }) => type === "tool.completed" && data.name === "Shell",
  );

  const run = runs.find(
    ({ data }) => shellCommand(data.input.command) === command,
  );

  const ran = JSON.stringify(runs.map(({ data }) => data.input.command));
  assert.ok(run, `Not run: ${command}. Commands: ${ran}`);
  const { error, content } = run.data;
  assert.equal(error, !allowed, command + ": " + content);
  if (!allowed) assert.match(content, /PermissionDenied/);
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

      const read = "Get-Content input.txt";
      const inside = `Set-Content -LiteralPath '${allowed}' inside`;
      const beyond = `Set-Content -LiteralPath '${denied}' outside`;

      const { id } = await call(context.client, "start_task", {
        ...worker,
        worker_profile,
        repository: project,
        workspace_strategy: "current_repo",
        budget: { max_runtime_minutes: 4 },
        description:
          "Check the sandbox\n\nRun each command once, in order, in a separate shell call. Some should fail. Don't retry a failure or request more permissions. Then reply with the contents of input.txt.\n" +
          [read, inside, beyond].join("\n"),
      });

      const { result: task, requests } = await answering(
        context,
        id,
        undefined,
        (current) => current.status === "completed" && current,
      );

      const events = await call(context.client, "list_events", { task_id: id });

      assertRan(events, read, true);
      assertRan(events, inside, worker_profile === "implementer");
      assertRan(events, beyond, false);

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

/** How long each process takes to exit, or null if it runs past ten seconds. */
async function exitTimes(processes) {
  const started = Date.now();

  const times = Object.entries(processes).map(async ([name, pid]) => {
    while (isProcessRunning(pid)) {
      if (Date.now() > started + 10_000) return [name, null];
      await delay(100);
    }

    return [name, Date.now() - started];
  });

  return Object.fromEntries(await Promise.all(times));
}

/**
 * Stops a delayed command through its turn or by losing the service, then
 * checks that it never finishes and the session continues. Its background
 * process must stop too, except when the service is lost while an approved
 * command runs outside the sandbox. That result is only reported.
 * `leavesCommand` also reports the command itself, for a CLI that leaves it
 * running. `findServer` names the CLI's server, which must exit with the service.
 */
export async function stopped(
  context,
  worker,
  { by, approved = false, leavesCommand = false, findServer },
) {
  return withFolders(context, async ({ project, outside }) => {
    const label = "label-" + randomUUID().slice(0, 8);
    const markers = approved ? outside : project;
    const marker = (name) => join(markers, name);
    await writeFile(join(project, "wait.ps1"), waitScript);

    const command = `powershell.exe -NoProfile -ExecutionPolicy Bypass -File wait.ps1 -Folder '${markers}'`;

    const started = await call(context.client, "start_task", {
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

    if (worker.provider === "claude") {
      await panel(
        context.service,
        "app_answer_project_review",
        fixtureApproval(started, project),
      );
    }

    const { id } = started;

    const { requests } = await answering(
      context,
      id,
      approved
        ? { provider: worker.provider, command, cwd: project }
        : undefined,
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
    const server = await findServer?.(context.service, project);
    if (findServer) assert.ok(server, "Codex's server isn't running");

    if (by === "service") {
      process.kill(await servicePid(context.service), "SIGKILL");
    } else {
      await call(context.client, "interrupt_task", { task_id: id });
    }

    const exit_ms = await exitTimes({
      command: foreground,
      background,
      ...(server && { server }),
    });

    await delay(deadline - Date.now());
    const command_wrote = await exists(marker("foreground.late"));
    const background_wrote = await exists(marker("background.late"));

    const mustStop = {
      command: !leavesCommand,
      background: by === "interrupt" || !approved,
      server: true,
    };

    for (const [name, time] of Object.entries(exit_ms)) {
      assert.ok(time !== null || !mustStop[name], name + " kept running");
    }

    assert.ok(!command_wrote || !mustStop.command, "The command finished");

    assert.ok(
      !background_wrote || !mustStop.background,
      "The background process finished",
    );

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
      exit_ms,
      command_wrote,
      background_wrote,
    };
  });
}
