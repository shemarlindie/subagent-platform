import assert from "node:assert/strict";
import { execFile } from "node:child_process";
import {
  access,
  mkdir,
  mkdtemp,
  readFile,
  realpath,
  rm,
} from "node:fs/promises";
import { tmpdir } from "node:os";
import { delimiter, isAbsolute, join, relative, sep } from "node:path";
import { setTimeout as delay } from "node:timers/promises";
import { promisify } from "node:util";

import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { StdioClientTransport } from "@modelcontextprotocol/sdk/client/stdio.js";

import {
  inspectProcess,
  isExtensionService,
} from "../src/core/service/platform/service/process-info.ts";
import { busyStatuses } from "../src/core/shared/tasks/model.ts";
import { extractPackage } from "../tests/support/packed-package.ts";
import { freePort, serviceEnv, stopService } from "../tests/support/service.ts";

export const exec = promisify(execFile);

function outsideCheckout(path) {
  const rel = relative(process.cwd(), path);

  return isAbsolute(rel) || rel === ".." || rel.startsWith(".." + sep);
}

/** Exercise the package through the same stdio entry the host launches. */
async function connect(pkg, service, cwd) {
  const env = serviceEnv(service);
  delete env.NODE_OPTIONS;
  delete env.NODE_PATH;

  // npm prepends checkout binaries when invoking scripts.
  const path = Object.keys(env).find((key) => key.toUpperCase() === "PATH");
  assert.ok(path, "The qualification process needs PATH");

  env[path] = env[path]
    .split(delimiter)
    .filter((dir) => isAbsolute(dir) && outsideCheckout(dir))
    .join(delimiter);

  const client = new Client({ name: "package-qualification", version: "1" });

  await client.connect(
    new StdioClientTransport({
      command: process.execPath,
      args: [join(pkg, "dist/stdio.js")],
      env,
      cwd,
      stderr: "inherit",
    }),
  );

  return client;
}

export async function call(client, name, args = {}) {
  const result = await client.callTool({ name, arguments: args });
  if (result.isError) throw new Error(name + ": " + result.content[0]?.text);

  return (
    result.structuredContent?.result ??
    JSON.parse(result.content[0].text).result
  );
}

/** User-only controls on the disposable service, including worktree cleanup. */
export async function panel(service, name, args) {
  const token = (
    await readFile(join(service.data, "admin-token"), "utf8")
  ).trim();

  const res = await fetch(
    "http://127.0.0.1:" + service.port + "/api/user-tools/" + name,
    {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        Authorization: "Bearer " + token,
        "X-Subagent-Platform": "1",
      },
      body: JSON.stringify(args),
    },
  );

  const body = await res.json();

  if (!res.ok || body.error) {
    throw new Error(
      name + ": " + (body.error?.message ?? body.error ?? res.status),
    );
  }

  return body.result;
}

export async function until(description, check) {
  const end = Date.now() + 150_000;

  do {
    const result = await check();
    if (result) return result;
    await delay(200);
  } while (Date.now() < end);

  throw new Error("Timed out waiting for " + description);
}

/** Deletes a task and its native session once `check` accepts the preview. */
export async function deleteTask(service, task, check = () => {}) {
  const selection = { task_ids: [task.id], delete_agent_task: true };
  const preview = await panel(service, "app_preview_task_deletion", selection);
  assert.equal(preview.tasks.length, 1);
  assert.equal(preview.tasks[0].id, task.id);
  check(preview.tasks[0]);
  assert.ok(preview.confirmation);

  const removed = await panel(service, "app_delete_tasks", {
    ...selection,
    confirmation: preview.confirmation,
  });

  assert.equal(removed.status, "deleted");
  await assert.rejects(access(task.session_state_ref), { code: "ENOENT" });
}

export function completed(client, id, turn) {
  return until("turn " + turn + " to complete", async () => {
    const task = await call(client, "get_task", { task_id: id });
    if (task.turn < turn) return;

    if (["interrupted", "failed", "waiting"].includes(task.status)) {
      throw new Error(
        "Turn " +
          turn +
          " " +
          task.status +
          ": " +
          (task.error ?? task.pending_input?.tool ?? ""),
      );
    }

    return task.status === "completed" && task;
  });
}

/** The PID of the disposable service, after verifying that it owns its data. */
export async function servicePid({ data }) {
  const lock = join(data, "service.pid");
  const pid = Number(await readFile(lock, "utf8"));
  const owner = inspectProcess(pid);

  assert.ok(
    owner && isExtensionService(owner, lock),
    "Cannot verify the qualification service",
  );

  return pid;
}

async function project(root, git) {
  const dir = join(root, git ? "repository" : "folder");
  await mkdir(dir);

  if (git) {
    await exec("git", ["init", "-q", dir]);

    await exec("git", [
      "-C",
      dir,
      "-c",
      "user.name=Qualification",
      "-c",
      "user.email=qualification@example.invalid",
      "-c",
      "commit.gpgSign=false",
      "commit",
      "-qm",
      "Fixture",
      "--allow-empty",
    ]);
  }

  return dir;
}

/** Identify the selected installation, including the service launched by the proxy. */
async function checkPackage(pkg, service) {
  assert.ok(
    outsideCheckout(await realpath(pkg)),
    "Extract outside the checkout",
  );

  await assert.rejects(access(join(pkg, "node_modules")), { code: "ENOENT" });
  const about = await panel(service, "app_get_about", {});
  assert.equal(about.installation, "package");

  const info = JSON.parse(
    await readFile(join(service.data, "service.json"), "utf8"),
  );

  assert.equal(await realpath(info.installRoot), pkg);

  return about.build;
}

/** Deletes the native sessions a failed scenario left, naming any it can't. */
async function deleteSessions(context) {
  // The scenario may have stopped the service, and connecting starts it again.
  await context.connect();
  const { client, service } = context;
  const failures = [];

  const tasks = await call(client, "list_tasks", {
    scope: "all",
    archived: "include",
  });

  for (const { id } of tasks) {
    const args = { task_id: id };
    let task = await call(client, "get_task", args);

    try {
      if (busyStatuses.includes(task.status)) {
        await call(client, "interrupt_task", args);
        task = await call(client, "get_task", args);
      }

      if (task.session_id) await deleteTask(service, task);
    } catch (error) {
      failures.push(`Session ${task.session_id} remains: ${error.message}`);
    }
  }

  if (failures.length) throw new Error(failures.join("\n"));
}

/** Runs `check` against the packaged service with its own data, then stops it. */
export async function withPackage(check) {
  const root = await realpath(
    await mkdtemp(join(tmpdir(), "package-qualification-")),
  );

  const service = { data: join(root, "data"), port: await freePort() };
  const context = { service };
  const failures = [];

  try {
    const { pkg } = await extractPackage(root);

    context.register = (dir) =>
      exec(
        process.execPath,
        [join(pkg, "dist/projects-cli.js"), "register", dir],
        { env: serviceEnv(service), cwd: root },
      );

    // The proxy starts a service when none is running.
    context.connect = async () => {
      await context.client?.close();
      context.client = await connect(pkg, service, root);
    };

    context.repository = await project(root, true);
    context.folder = await project(root, false);
    await context.register(context.repository);
    await context.register(context.folder);
    await context.connect();

    context.workers = await call(context.client, "list_workers", {
      catalog: "omit",
    });

    context.build = await checkPackage(pkg, service);
    await check(context);
  } catch (error) {
    failures.push(error);
  }

  // Attempt every cleanup step in order. Preserve service data if cleanup fails.
  const cleanupFailures = [];

  for (const cleanup of [
    () => failures.length && context.build && deleteSessions(context),
    () => context.client?.close(),
    () =>
      stopService(service).catch((error) => {
        if (error.code !== "ENOENT") throw error;
      }),
  ]) {
    try {
      await cleanup();
    } catch (error) {
      cleanupFailures.push(error);
    }
  }

  if (!cleanupFailures.length) {
    await rm(root, { recursive: true, force: true, maxRetries: 6 }).catch(
      (error) => cleanupFailures.push(error),
    );
  }

  if (cleanupFailures.length) {
    throw new AggregateError(
      [...failures, ...cleanupFailures],
      "Qualification cleanup failed. Inspect " + root,
    );
  }

  if (failures.length) throw failures[0];
}

/** Runs one scenario and prints its outcome with the build and CLI it used. */
export async function report(context, worker, details, scenario) {
  const { build } = context;

  const record = {
    ...details,
    platform: process.platform,
    arch: process.arch,
    cli: worker.readiness.details.version,
    plugin: build.version,
    commit: build.commit ?? null,
    built_at: build.built_at,
    dirty: build.dirty ?? null,
  };

  try {
    const evidence = await scenario(context);
    console.log(JSON.stringify({ ...record, outcome: "passed", ...evidence }));
  } catch (error) {
    console.error(
      JSON.stringify({ ...record, outcome: "failed", message: error.message }),
    );

    throw error;
  }
}
