import { expect, it } from "vitest";

import { workerIntegrations } from "./integrations.ts";

it("blocks the parent plugin and its MCP server when other integrations are enabled", () => {
  const config = {
    plugins: { "subagent-platform@local": {}, "other@local": {} },
    mcp_servers: { subx: {}, other: {} },
  };

  expect(workerIntegrations(config, true)).toEqual({
    plugins: { "subagent-platform@local": { enabled: false } },
    mcp_servers: { subx: { command: "/usr/bin/false", enabled: false } },
  });
});
