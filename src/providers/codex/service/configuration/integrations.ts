import { z } from "zod";

export const integrationConfig = z.object({
  windows: z.object({ sandbox: z.string().nullish() }).nullish(),
  features: z
    .object({
      prefer_mxc: z.boolean().nullish(),
      fast_mode: z.boolean().nullish(),
      ultrafast_mode: z.boolean().nullish(),
    })
    .nullish(),
  agents: z.object({ enabled: z.boolean().nullish() }).nullish(),
  plugins: z.record(z.string(), z.unknown()).nullish(),
  projects: z
    .record(z.string(), z.object({ trust_level: z.string().nullish() }))
    .nullish(),
  model: z.string().nullish(),
  model_reasoning_effort: z.string().nullish(),
  service_tier: z.string().nullish(),
  developer_instructions: z.string().nullish(),
  mcp_servers: z
    .record(z.string(), z.object({ url: z.string().nullish() }))
    .nullish(),
  skills: z
    .object({
      config: z
        .array(z.object({ path: z.string(), enabled: z.boolean() }))
        .optional(),
    })
    .nullish(),
});

export const configLayer = z.object({
  name: z.object({ type: z.string() }),
  disabledReason: z.string().nullish(),
});

export const parentServer = "subx";

/** Whether a plugin ID such as `name@marketplace` names the parent plugin. */
export function isParentPlugin(id: string) {
  return id.split("@")[0] === "subagent-platform";
}

/** The parent plugin and its service proxy must not load in workers, so they cannot delegate again. */
export function workerIntegrations(
  config: z.infer<typeof integrationConfig>,
  enabled: boolean,
) {
  if (!enabled) {
    return { mcp_servers: disabledServers(config.mcp_servers) };
  }

  const plugins = Object.keys(config.plugins ?? {}).filter(isParentPlugin);
  const server = config.mcp_servers?.[parentServer];

  return {
    plugins: Object.fromEntries(plugins.map((id) => [id, { enabled: false }])),
    ...(server && { mcp_servers: disabledServers({ [parentServer]: server }) }),
  };
}

/** A partial or empty table leaves lower-layer servers enabled. Match each transport. */
function disabledServers(
  servers: z.infer<typeof integrationConfig>["mcp_servers"],
) {
  return Object.fromEntries(
    Object.entries(servers ?? {}).map(([name, server]) => [
      name,
      server.url
        ? { url: "http://127.0.0.1", enabled: false }
        : { command: "/usr/bin/false", enabled: false },
    ]),
  );
}
