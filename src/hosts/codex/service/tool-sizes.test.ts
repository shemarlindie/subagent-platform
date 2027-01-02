import assert from "node:assert/strict";

import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { InMemoryTransport } from "@modelcontextprotocol/sdk/inMemory.js";
import { onTestFinished, test } from "vitest";

import type { Control } from "../../../core/service/features/tasks/runtime/control.ts";
import { serverInstructions } from "../../../core/service/platform/host/instructions.ts";
import { mcp } from "../../../core/service/platform/server/mcp.ts";
import { settingsDefaults } from "../../../core/shared/settings/settings-schema.ts";
import { codexHost } from "./host.ts";

const instructions = serverInstructions(true);

/** The tools Codex offers the model, as it receives them. */
async function agentTools() {
  const control = {
    settings: { shared: () => settingsDefaults("claude") },
  } as unknown as Control;

  const server = mcp(control, "alice", codexHost, "app.html");
  const [near, far] = InMemoryTransport.createLinkedPair();
  await server.connect(far);
  const client = new Client({ name: "test", version: "1" });
  await client.connect(near);
  onTestFinished(() => client.close());
  const { tools } = await client.listTools();

  return tools.filter(({ _meta }) => {
    const ui = _meta?.ui as { visibility?: string[] } | undefined;

    return ui?.visibility?.includes("model") ?? true;
  });
}

// Codex cuts instructions and descriptions at 1,000 bytes, and silently hides
// tools over 8,000 bytes each or 64,000 in total. It repeats the instructions
// on every tool. The limits here are lower, to catch growth early and leave
// room for other Agent Plugins, which share the total. Until a model searches
// for our tools, Codex shows it only the first 250 characters of the first
// line. Its limits are constants in codex-rs: core/src/mcp_tool_exposure.rs,
// core/src/tools/handlers/mcp.rs, tools/src/mcp_tool.rs and
// core/src/context/world_state/tools.rs.
test("agent tools stay well under Codex's size limits", async () => {
  const bytes = (text: string) => Buffer.byteLength(text);

  const limit = (name: string, size: number, max: number) =>
    assert.ok(size <= max, `${name}: ${size} bytes, over our ${max}`);

  const reduced = serverInstructions(false);
  limit("instructions", bytes(instructions), 500);
  limit("instructions without additional tools", bytes(reduced), 560);

  for (const text of [instructions, reduced]) {
    const [firstLine = ""] = text.split("\n");
    limit("first line", bytes(firstLine), 250);
  }

  const tools = await agentTools();
  assert.ok(tools.some(({ name }) => name === codexHost.panel.name));

  const sizes = tools.map(
    ({ name, description = "", inputSchema: parameters }) => {
      limit(`${name} description`, bytes(description), 700);

      const size = bytes(
        JSON.stringify({
          type: "namespace",
          name: "mcp__subx",
          description: instructions,
          tools: [
            { type: "function", name, description, strict: false, parameters },
          ],
        }),
      );

      limit(name, size, 7_000);

      return size;
    },
  );

  const total = sizes.reduce((sum, size) => sum + size, 0);
  limit("all tools", total, 56_000);
});
