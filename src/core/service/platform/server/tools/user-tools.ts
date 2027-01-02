import { z } from "zod";

import { groupAnswer } from "../../../../shared/projects/project-review.ts";
import { aboutInfo, openDataDirectory } from "../../service/about.ts";
import { activeRuntime } from "../../wsl/windows-host.ts";
import { activityTools } from "./activity-tools.ts";
import { tool, type ToolContext } from "./definition.ts";
import { messageTools } from "./message-tools.ts";
import { panelTimingTool } from "./panel-timing-tool.ts";
import { panelViewTools } from "./panel-view-tools.ts";
import { pendingUpdateTools } from "./pending-update-tools.ts";
import { projectTools } from "./project-tools.ts";
import { queueTools } from "./queue-tools.ts";
import { responseTool } from "./response.ts";
import { runtimeTools } from "./runtime-tools.ts";
import { settingsTools } from "./settings-tools.ts";
import { settingsTransferTools } from "./settings-transfer-tools.ts";
import { taskDeletionTools } from "./task-lifecycle-tools.ts";
import { taskTools } from "./task-tools.ts";

/**
 * App-only tools, named with an `app_` prefix, including the host's own. The
 * panel and host call them on the user's behalf. `callTool` refuses them to
 * other callers.
 */
export function userTools(context: ToolContext) {
  const { c, owner, host } = context;

  return {
    app_get_about: tool({
      title: "Get plugin details",
      readOnly: true,
      description:
        "User interface only: plugin build, SDK versions and local runtime diagnostics.",
      schema: z.strictObject({ refresh: z.boolean().default(false) }),
      run: ({ refresh }) => aboutInfo(c, refresh),
    }),
    app_open_data_directory: tool({
      title: "Open data folder",
      description:
        "User interface only: open the service data directory in the service host's file manager.",
      schema: z.strictObject({}),
      run: () => openDataDirectory(),
    }),
    app_set_up_sandbox: tool({
      title: "Set up sandbox",
      description:
        "User interface only: set up the provider's command sandbox on this computer with the option the user pressed. Without an option, wait for a running setup. Returns within 20 seconds.",
      schema: z.strictObject({
        provider: z.string(),
        option: z.string().optional(),
      }),
      run: async ({ provider, option }) => {
        const setup = c.providers.get(provider)?.sandboxSetup;

        if (!setup) {
          throw new Error("Sandbox setup is unavailable for this worker.");
        }

        if (option) setup.start(option);

        return setup.wait(20_000);
      },
    }),
    ...(activeRuntime() && runtimeTools),
    ...host.tools?.(context),
    ...projectTools(c, owner),
    ...taskTools(context),
    app_set_review_servers: tool({
      title: "Change MCP server access for project review",
      description:
        "User interface only. Change the server choice on a pending review.",
      schema: groupAnswer
        .pick({ requests: true })
        .extend({ servers: z.boolean() }),
      run: ({ requests, servers }) =>
        c.reviews.setServers(owner, requests, servers),
    }),
    ...messageTools(context),
    ...queueTools(context),
    ...panelViewTools(context),
    app_respond: tool({
      ...responseTool({ ...context, authority: "user" }),
      title: "Answer request from panel",
      description: "User interface only. Submit the exact pending decision.",
    }),
    ...settingsTools(context),
    ...settingsTransferTools(context),
    ...activityTools(c, owner),
    app_record_timing: panelTimingTool(),
    ...taskDeletionTools(c, owner),
    ...pendingUpdateTools(c, owner),
  };
}
