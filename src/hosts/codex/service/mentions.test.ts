import assert from "node:assert/strict";
import { resolve } from "node:path";

import { test } from "vitest";

import {
  mentionTestModeEnv,
  resolveMentionSearchEnv,
  searchAgentMentions,
} from "./mentions.ts";

test("stdio mention settings use package-relative .env paths and keep MCP overrides", () => {
  const packageRoot = "/checkout";

  const localEnvironment = {
    SUBAGENT_PLATFORM_DATA: ".subagent-platform/live",
    [mentionTestModeEnv]: "1",
  };

  assert.deepEqual(resolveMentionSearchEnv({}, localEnvironment, packageRoot), {
    SUBAGENT_PLATFORM_DATA: resolve(
      packageRoot,
      localEnvironment.SUBAGENT_PLATFORM_DATA,
    ),
    [mentionTestModeEnv]: "1",
  });

  assert.deepEqual(
    resolveMentionSearchEnv(
      {
        SUBAGENT_PLATFORM_DATA: "relative-from-cwd",
        [mentionTestModeEnv]: "0",
      },
      localEnvironment,
      packageRoot,
    ),
    {
      SUBAGENT_PLATFORM_DATA: "relative-from-cwd",
      [mentionTestModeEnv]: "0",
    },
  );
});

test("composer mention search returns Claude for the server name and provider queries", async () => {
  const search = async (query: string, provider = "claude") =>
    (
      await searchAgentMentions(query, [{ provider, profiles: ["reviewer"] }], {
        [mentionTestModeEnv]: "0",
      })
    ).items;

  for (const query of [
    "",
    "Claude",
    "review",
    "Delegate to Claude",
    "worker",
    "subx",
    "subx Claude",
  ]) {
    assert.equal((await search(query))[0]?.name, "Claude");
  }

  assert.deepEqual(await search("unrelated"), []);
  assert.deepEqual(await search("Claude", "fixture"), []);
});
