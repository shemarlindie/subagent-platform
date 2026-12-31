import {
  mkdir,
  readdir,
  readFile,
  realpath,
  rename,
  symlink,
  unlink,
  writeFile,
} from "node:fs/promises";
import { delimiter, dirname, join } from "node:path";

import { expect, it, vi } from "vitest";

import { testDirectory } from "../../../../../tests/support/helpers.ts";
import { testDirectoryLinks } from "../../../../../tests/support/links.ts";
import { windowsCommand } from "../../../../../tests/support/windows-command.ts";
import {
  codexAppServer,
  installCodex,
  writeExecutable,
} from "../../../cli-test-harness.ts";
import { AppServerClient } from "../runtime/app-server-client.ts";
import { CodexDiscovery } from "./discovery.ts";
import { CodexCli } from "./executable.ts";
import { launchSettings } from "./launch-settings.ts";

it("isolates discovery failures and refreshes the installed CLI and paginated catalog", async (t) => {
  const root = await testDirectory(t, "codex-discovery-");

  await installCodex(root);

  const env = {
    PATH: [root, dirname(process.execPath)].join(delimiter),
    HOME: root,
    OPENAI_API_KEY: "fixture",
    CODEX_HOME: join(root, "parent-home"),
  };

  const launch = launchSettings(codexAppServer, {
    ...env,
    PORT: "1",
    SUBAGENT_PLATFORM_TOKEN: "private",
    SUBAGENT_EXTENSION_FOR_CODEX_DATA: "private",
  });

  expect(launch.env).toEqual(env);

  const discovery = new CodexDiscovery(root, env, process.platform, "arm64");

  expect(
    (await new CodexDiscovery(root, env, "aix", "arm64").read()).readiness
      .ready,
  ).toBe(false);

  const mode = join(root, "discovery-mode");

  await writeFile(mode, "old");
  const old = await discovery.read({ refresh: true });

  expect(old.readiness).toMatchObject({
    ready: false,
    message: expect.stringContaining("too old. Install 0.172.0 or later"),
    details: {
      version: "0.99.0",
      minimum_version: "0.172.0",
      problem: "too_old",
    },
  });

  await expect(discovery.withConfigClient(async () => true)).rejects.toThrow(
    "too old",
  );

  const calls = () => readFile(mode + ".calls", "utf8");
  const clock = vi.spyOn(Date, "now").mockReturnValue(Date.now() + 600_000);
  await discovery.read({ retryFailed: true });
  expect(await calls()).toBe("--version\n");
  clock.mockRestore();

  await writeFile(mode, "signed-out");
  const signedOut = new CodexDiscovery(root, env, process.platform, "arm64");

  await signedOut.withConfigClient(async (client) => {
    expect(client.home).toBe(join(await realpath(root), "parent-home"));

    await expect(client.request("config/read", {})).resolves.toMatchObject({
      layers: [],
    });
  });

  expect(await calls()).not.toContain("account/read");

  // A model provider with its own credentials needs no OpenAI account.
  await writeFile(mode, "custom provider");
  expect((await discovery.read({ refresh: true })).readiness.ready).toBe(true);

  // Windows keeps separate sign-ins, so the message names the distro.
  await writeFile(mode, "signed-out");
  vi.stubEnv("SUBAGENT_PLATFORM_WSL_EXE", "/mnt/c/Windows/System32/wsl.exe");
  vi.stubEnv("WSL_DISTRO_NAME", "Ubuntu");

  expect((await discovery.read({ refresh: true })).readiness).toMatchObject({
    ready: false,
    message: "Run codex login in Ubuntu, then recheck.",
    details: { problem: "signed_out", version: "0.172.0" },
  });

  vi.unstubAllEnvs();

  for (const [value, message] of [
    ["prerelease", "too old"],
    ["unreadable", "Check codex --version"],
    ["unsupported", "required app-server protocol"],
    ["offline", "connection"],
    ["timeout", "timed out"],
  ] as const) {
    await writeFile(mode, value);
    const { readiness } = await discovery.read({ refresh: true });
    expect(readiness.ready).toBe(false);
    expect(readiness.message).toContain(message);
  }

  const failedCalls = await calls();
  const now = Date.now();
  const later = vi.spyOn(Date, "now").mockReturnValue(now);
  await writeFile(mode, "ready");
  expect((await discovery.read()).readiness.ready).toBe(false);
  expect(await calls()).toBe(failedCalls);
  later.mockReturnValue(now + 30_000);
  const result = await discovery.read();
  later.mockRestore();

  expect(result.readiness).toMatchObject({
    ready: true,
    details: { version: "0.172.0", minimum_version: "0.172.0" },
  });

  expect(result.readiness.credential_expires_at).toBeUndefined();

  const beforeFailedLaunch = await readdir(root);

  for (const [value, message] of [
    ["incompatible", "required app-server protocol. Install Codex CLI 0.172.0"],
    ["server launch failed", "Codex exited before its app server started"],
  ] as const) {
    await writeFile(mode, value);

    expect(
      (await discovery.read({ refresh: true })).readiness.message,
    ).toContain(message);

    await writeFile(mode, "ready");
    const elapsed = vi.spyOn(Date, "now").mockReturnValue(Date.now() + 60_000);

    const cached = await discovery.read({
      retryFailed: value === "incompatible",
    });

    expect(cached.readiness.ready).toBe(value === "server launch failed");
    elapsed.mockRestore();
  }

  expect((await readdir(root)).sort()).toEqual(beforeFailedLaunch.sort());
  expect(await calls()).not.toContain("model/list");

  const [models] = await Promise.all([
    discovery.models(),
    discovery.models({ retryFailed: true }),
  ]);

  const modelCalls = async () =>
    (await calls()).split("\n").filter((method) => method === "model/list")
      .length;

  expect(await modelCalls()).toBe(2);
  expect(models.map((m) => m.value)).toEqual(["default", "first", "second"]);

  expect(models[0]?.supportedEffortLevels).toEqual(["low", "high"]);

  await writeFile(mode, "partial catalog");
  expect(await discovery.models({ retryFailed: true })).toEqual(models);

  const { models: partial, partial: incomplete } = await discovery.catalog({
    refresh: true,
  });

  expect(incomplete).toBe(true);
  expect(partial.map((choice) => choice.value)).toEqual(["default", "first"]);
  const time = Date.now();
  const expiry = vi.spyOn(Date, "now").mockReturnValue(time + 299_000);
  await writeFile(mode, "catalog outage");
  expect(await discovery.models()).toEqual(partial);
  expiry.mockReturnValue(time + 300_001);
  await expect(discovery.models()).rejects.toThrow(/connection/);
  await writeFile(mode, "ready");
  expiry.mockReturnValue(time + 600_000);
  await expect(discovery.models()).rejects.toThrow(/connection/);
  expect(await modelCalls()).toBe(5);
  expect(await discovery.models({ refresh: true })).toEqual(models);
  expiry.mockRestore();

  const project = join(root, "other-project");
  await mkdir(project);
  await writeFile(mode, "partial catalog");

  expect(
    (await discovery.models({}, project)).map((choice) => [
      choice.value,
      choice.resolvedModel,
      choice.resolvedEffort,
      choice.speeds?.map(({ id }) => id),
    ]),
  ).toEqual([
    ["default", "second", "high", undefined],
    ["first", "first", "high", ["fast"]],
  ]);

  // Reading another folder keeps this one's list.
  expect(await discovery.models()).toEqual(models);

  await writeFile(mode, "managed");
  const { readiness, policy } = await discovery.read({ refresh: true });

  expect(readiness).toMatchObject({
    ready: true,
    details: { version: "0.180.0+build.2", minimum_version: "0.172.0" },
  });

  // Codex's own default offers Fast, and the managed model isn't known to.
  expect((await discovery.models({}, project))[0]).toEqual({
    value: "default",
    displayName: "Default",
    resolvedModel: "managed-model",
    description: "Use the default model (currently managed-model)",
    resolvedEffort: "low",
  });

  expect(policy?.notes).toContainEqual({
    label: "Required features",
    detail: "code_mode_host, multi_agent_v2",
  });

  expect(
    policy?.notes.some(({ label }) => label === "Worker availability"),
  ).toBe(false);
});

it("exposes quota only for the current ChatGPT workspace and ignores a late account response", async (t) => {
  const root = await testDirectory(t, "codex-quota-");

  if (process.platform !== "win32") {
    await symlink(process.execPath, join(root, "node"));
  }

  const discovery = new CodexDiscovery(root, {
    HOME: root,
    PATH: root,
    CODEX_HOME: "codex-home",
  });

  const reader = discovery.planUsage;
  const mode = join(root, "discovery-mode");
  const now = Date.now;
  let offset = 0;
  vi.spyOn(Date, "now").mockImplementation(() => now() + offset);

  const select = async (value: string) => {
    await writeFile(mode, value);
    offset += 10_000;
  };

  expect(await reader.refreshNow()).toBe("unavailable");
  expect(reader.current()).toBeNull();

  await select("old");
  await installCodex(root);
  await reader.refreshNow();
  expect(reader.current()).toBeNull();
  await select("ready");
  await discovery.read({ refresh: true });
  await reader.refreshNow();
  expect(reader.current()?.windows[0]?.utilization).toBe(0.42);

  // A relative home in another workspace can hold another account.
  const project = join(root, "project");
  await mkdir(project);
  await select("other workspace");
  await discovery.read({ refresh: true }, project);
  expect(reader.current()?.windows[0]?.utilization).toBe(0.42);

  const changed = vi.fn();
  discovery.accountChanged = changed;
  await select("ready");
  await discovery.read({ refresh: true }, project);
  expect(changed).toHaveBeenCalledExactlyOnceWith(project);

  // Hold the older account reply while a readiness check observes the switch.
  const held = Promise.withResolvers<void>();
  const release = Promise.withResolvers<void>();
  const request = AppServerClient.prototype.request;

  let heldAlready = false;

  const rpc = vi
    .spyOn(AppServerClient.prototype, "request")
    .mockImplementation(async function (this: AppServerClient, method, params) {
      const result = await request.call(this, method, params);

      if (method === "account/read" && !heldAlready) {
        heldAlready = true;
        held.resolve();
        await release.promise;
      }

      return result;
    });

  const pending = reader.refreshNow();

  try {
    await held.promise;
    await select("other workspace");
    await discovery.read({ refresh: true });
    expect(reader.current()).toEqual({ provider: "codex", windows: [] });
  } finally {
    release.resolve();
    await pending;
  }

  expect(reader.current()).toEqual({ provider: "codex", windows: [] });

  for (const [state, gap] of [
    ["api-key", "no_limits"],
    ["signed-out", "signed_out"],
  ] as const) {
    await select(state);
    rpc.mockClear();
    expect(await reader.refreshNow()).toBe(gap);
    expect(reader.current()).toBeNull();

    expect(
      rpc.mock.calls.some(([method]) => method === "account/rateLimits/read"),
    ).toBe(false);
  }

  // A failed read can't confirm the earlier sign-out.
  offset += 10_000;
  rpc.mockRejectedValue(new Error("offline"));
  expect(await reader.refreshNow()).toBe("unavailable");
});

testDirectoryLinks(
  "detects replacement of the npm platform binary behind an unchanged launcher",
  async (linkDirectory, t) => {
    const root = await testDirectory(t, "codex-npm-");
    const windows = process.platform === "win32";

    const cli = new CodexCli(
      { PATH: root },
      windows ? "win32" : "darwin",
      "x64",
    );

    expect((await cli.status({})).message).toContain("Install Codex");
    const packages = join(root, "node_modules/@openai");
    const wrapper = join(packages, "codex/bin/codex.js");

    const dependency = join(
      packages,
      windows ? "codex-win32-x64" : "codex-darwin-x64",
    );

    const vendor = windows
      ? "vendor/x86_64-pc-windows-msvc/bin/codex.exe"
      : "vendor/x86_64-apple-darwin/bin/codex";

    const binary = join(dependency, vendor);
    await writeExecutable(wrapper, `exec "${binary}" "$@"`);
    const firstPackage = join(root, "package-one");
    await mkdir(firstPackage);
    await linkDirectory(firstPackage, dependency);
    await writeFile(join(dependency, "package.json"), "{}");

    if (windows) await writeFile(join(root, "codex.cmd"), "");
    else await symlink(wrapper, join(root, "codex"));
    const output = join(root, "version");
    const calls = join(root, "calls");
    const program = `echo probe >> "${calls}"\n/bin/cat "${output}"`;

    const install = (path: string) =>
      windows
        ? windowsCommand(
            path,
            `File.AppendAllText(${JSON.stringify(calls)},"probe\\n");if(File.Exists(${JSON.stringify(output)})) Console.Write(File.ReadAllText(${JSON.stringify(output)}));`,
          )
        : writeExecutable(path, program);

    await install(binary);
    expect((await cli.status({ retryFailed: true })).ready).toBe(false);
    await writeFile(output, "codex-cli 0.172.0");
    expect((await cli.status({})).ready).toBe(false);
    expect((await cli.status({ retryFailed: true })).ready).toBe(true);
    await writeFile(output, "codex-cli 0.100.0");
    expect((await cli.status({ retryFailed: true })).ready).toBe(true);
    await install(binary + ".new");
    await rename(binary + ".new", binary);
    expect((await cli.status({})).details.problem).toBe("too_old");
    // A linked installation can repoint the platform package and keep the old files.
    const nextPackage = join(root, "package-two");
    const nextBinary = join(nextPackage, vendor);
    await install(nextBinary);
    await writeFile(join(nextPackage, "package.json"), "{}");
    await writeFile(output, "codex-cli 0.180.0");
    await linkDirectory(nextPackage, dependency + ".new");
    if (windows) await unlink(dependency);
    await rename(dependency + ".new", dependency);
    expect((await cli.status({})).details.version).toBe("0.180.0");
    expect(await readFile(calls, "utf8")).toBe("probe\nprobe\nprobe\nprobe\n");
  },
);
