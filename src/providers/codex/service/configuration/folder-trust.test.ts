import { expect, it, vi } from "vitest";

import { task } from "../../../../../dev/service/fixture-provider-test-helpers.ts";
import { codexFolderTrust } from "./folder-trust.ts";
import { readWorkspaceSkills } from "./workspace-skills.ts";

const repository = "/fixture/repository";
const decision = { repository, choice: "trusted", version: "1" } as const;
const check = () => {};

function layers(version: string, choice?: string) {
  return {
    layers: [
      {
        name: { type: "user" },
        version,
        config: {
          projects: choice ? { [repository]: { trust_level: choice } } : {},
        },
      },
    ],
  };
}

it("reads back the current state after a conflict, write failure or unexpected effective choice", async () => {
  const request = vi.fn<() => Promise<unknown>>();
  const trust = codexFolderTrust((operation) => operation({ request }));
  request.mockResolvedValueOnce(layers("2", "untrusted"));

  expect(await trust.write(decision, check)).toMatchObject({
    folder_trust: { effective: "untrusted", version: "2" },
    error: expect.any(String),
  });

  expect(request).toHaveBeenCalledTimes(1);

  request
    .mockResolvedValueOnce(layers("1"))
    .mockRejectedValueOnce(new Error("Write failed"))
    .mockResolvedValueOnce(layers("2", "untrusted"));

  expect(await trust.write(decision, check)).toMatchObject({
    folder_trust: { effective: "untrusted" },
    error: "Write failed",
  });

  request
    .mockResolvedValueOnce(layers("1"))
    .mockResolvedValueOnce({ status: "ok" })
    .mockResolvedValueOnce(layers("2", "untrusted"));

  expect(await trust.write(decision, check)).toMatchObject({
    folder_trust: { effective: "untrusted" },
    error: expect.stringMatching(/effective/),
  });
});

it("skips native access when project settings are off and returns required read errors to headless starts", async () => {
  const request = vi.fn().mockRejectedValue(new Error("Read failed"));
  const trust = codexFolderTrust((operation) => operation({ request }));
  const t = task();
  t.provider = "codex";

  t.provider_options = {
    codex: { approval_decider: "user", project_config: false },
  };

  expect(await trust.prepare(t, true, check)).toBeUndefined();
  await expect(trust.prepare(t, decision, check)).rejects.toThrow("turned off");
  expect(request).not.toHaveBeenCalled();

  t.provider_options = {
    codex: { approval_decider: "user", project_config: true },
  };

  await expect(trust.prepare(t, undefined, check)).rejects.toThrow(
    "Read failed",
  );
});

it.each([
  { choice: undefined, interaction: undefined, enabled: false },
  { choice: "untrusted", interaction: true as const, enabled: false },
  { choice: "trusted", interaction: true as const, enabled: true },
])(
  "applies $choice folder trust to task configuration",
  async ({ choice, interaction, enabled }) => {
    const request = vi.fn().mockResolvedValue(layers("1", choice));
    const trust = codexFolderTrust((operation) => operation({ request }));
    const t = task();
    t.provider = "codex";

    t.provider_options = {
      codex: { approval_decider: "user", project_config: true },
    };

    expect(await trust.prepare(t, interaction, check)).toBeUndefined();
    expect(t.provider_options.codex?.project_config).toBe(enabled);

    expect(t.folder_trust_pending).toBe(
      choice === undefined ? true : undefined,
    );

    expect(request.mock.calls.map(([method]) => method)).toEqual([
      "config/read",
    ]);
  },
);

it("uses native project layer status without taking a trust entry from project files", async () => {
  const project = {
    name: { type: "project" },
    version: "p",
    config: { projects: { [repository]: { trust_level: "trusted" } } },
  };

  const request = vi
    .fn()
    .mockResolvedValueOnce({
      layers: [
        ...layers("1", "untrusted").layers,
        {
          name: { type: "system" },
          version: "s",
          config: { projects: { [repository]: { trust_level: "trusted" } } },
        },
      ],
    })
    .mockResolvedValueOnce({
      layers: [
        { ...project, disabledReason: "Untrusted" },
        ...layers("1").layers,
      ],
    })
    .mockResolvedValueOnce({ layers: [project, ...layers("1").layers] })
    .mockResolvedValueOnce({
      layers: [
        { ...project, disabledReason: "Disabled" },
        ...layers("1", "trusted").layers,
      ],
    });

  const trust = codexFolderTrust((operation) => operation({ request }));
  expect((await trust.read(repository)).effective).toBe("untrusted");
  expect((await trust.read(repository)).effective).toBeNull();
  expect((await trust.read(repository)).effective).toBe("trusted");
  expect((await trust.read(repository)).effective).toBe("untrusted");
});

it("keeps an explicit decision and requires the task worktree to share the project's trust", async () => {
  const t = { ...task(), repository, workspace: repository + "-worktree" };

  const request = vi
    .fn()
    .mockResolvedValueOnce(layers("1", "untrusted"))
    .mockResolvedValueOnce(layers("1", "trusted"))
    .mockResolvedValueOnce(layers("1"));

  const trust = codexFolderTrust((operation) => operation({ request }));

  expect((await trust.trustTask(t, check)).error).toMatch(/marked untrusted/);

  expect((await trust.trustTask(t, check)).error).toMatch(/worktree/);

  expect(request.mock.calls.map(([method]) => method)).toEqual([
    "config/read",
    "config/read",
    "config/read",
  ]);

  expect(() => trust.trustedOptions(t, { project_config: false })).toThrow(
    "Load project settings is off",
  );
});

it("offers restricted opening on refusal and for personal startup risk with settings off", async () => {
  const home = "/fixture/home";
  const request = vi.fn().mockResolvedValue(layers("1", "untrusted"));
  const trust = codexFolderTrust((read) => read({ request, home }));

  const inspect = (settings: unknown) =>
    trust.inspect({ repository, settings });

  expect(await inspect({ integrations: false })).toMatchObject({
    review: "restricted",
    home,
    settings: false,
    skills: true,
  });

  expect(await inspect({ project_config: false })).toMatchObject({
    review: undefined,
    settings: false,
    skills: false,
  });

  const config = { mcp_servers: { personal: { command: "node" } } };

  request.mockResolvedValue({
    layers: [{ name: { type: "user" }, version: "2", config }],
  });

  expect((await inspect({ project_config: false })).review).toBe("restricted");

  expect(
    (await inspect({ project_config: false, integrations: false })).review,
  ).toBeUndefined();

  expect((await inspect({})).review).toBe("trust");

  expect(request.mock.calls.every(([method]) => method === "config/read")).toBe(
    true,
  );
});

it("restricted repository skills honor native exclusions and the settings switch", async () => {
  const t = { ...task(), repository, provider: "codex" };

  const skills = ["available", "disabled", "excluded"].map((name) => ({
    name,
    path: name,
    description: name,
    enabled: name !== "disabled",
    scope: "repo",
  }));

  const request = vi.fn(async (method: string) =>
    method === "config/read"
      ? {
          config: {
            skills: { config: [{ path: "excluded", enabled: false }] },
          },
          layers: [],
        }
      : { data: [{ cwd: repository, skills }] },
  );

  const read = (restricted_skills?: true) =>
    readWorkspaceSkills(
      { request },
      {
        ...t,
        provider_options: {
          codex: {
            approval_decider: "user",
            project_config: false,
            restricted_skills,
          },
        },
      },
    );

  const restricted = await read(true);
  expect(restricted.available).toEqual([skills[0]]);
  expect(restricted.overrides).toEqual([{ path: "excluded", enabled: false }]);
  const off = await read();
  expect(off.available).toEqual([]);
  expect(off.overrides).toContainEqual({ path: "available", enabled: false });
});
