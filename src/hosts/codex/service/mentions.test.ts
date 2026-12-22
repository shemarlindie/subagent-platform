import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import { join, resolve } from "node:path";

import { test } from "vitest";

import { testDirectory } from "../../../../tests/support/helpers.ts";
import { assertPrivate } from "../../../../tests/support/private-file.ts";
import {
  mentionSearchLogFilename,
  mentionTestModeEnv,
  readClaudeMention,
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

test("mention test mode always returns a sample and logs the query as JSONL", async (t) => {
  const directory = join(await testDirectory(t, "codex-mention-test-"), "data");

  const env = {
    SUBAGENT_PLATFORM_DATA: directory,
    [mentionTestModeEnv]: "1",
  };

  const result = await searchAgentMentions("unmatched query", [], env);
  const [item] = result.items;
  assert.ok(item);
  assert.equal(item.name, "Claude");
  assert.match(item.title ?? "", /sample/i);
  const { icons } = item;
  assert.ok(icons);

  assert.deepEqual(
    icons.map((icon) => icon.theme),
    ["light", "dark"],
  );

  assert.match(
    (await readClaudeMention(env)).contents[0]?.text ?? "",
    /test-only/i,
  );

  const logPath = join(directory, mentionSearchLogFilename);
  const [line] = (await readFile(logPath, "utf8")).trim().split("\n");
  assert.ok(line);

  assert.deepEqual(JSON.parse(line), {
    timestamp: JSON.parse(line).timestamp,
    query: "unmatched query",
    providerCheckSkipped: true,
    resultNames: ["Claude"],
    testMode: true,
  });

  await assertPrivate(logPath, true);
});
