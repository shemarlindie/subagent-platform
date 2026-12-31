import { agentActivityTools } from "./activity-tools.ts";
import type { ToolContext } from "./definition.ts";
import { agentMessageTools } from "./message-tools.ts";
import { agentPanelTools } from "./panel-view-tools.ts";
import { agentProjectTools } from "./project-tools.ts";
import { agentQueueTools } from "./queue-tools.ts";
import { responseTool } from "./response.ts";
import { agentSettingsTools } from "./settings-tools.ts";
import { agentTaskLifecycleTools } from "./task-lifecycle-tools.ts";
import { agentTaskTools } from "./task-tools.ts";
import { agentUsageTools } from "./usage-tools.ts";
import { agentWorkerTools } from "./worker-tools.ts";

/** Tools the parent agent calls; the panel uses some of them too. */
export function agentTools(context: ToolContext) {
  return {
    ...agentPanelTools(context),
    ...agentProjectTools(context),
    ...agentSettingsTools(context),
    ...agentWorkerTools(context),
    ...agentUsageTools(context),
    ...agentTaskTools(context),
    ...agentTaskLifecycleTools(context),
    ...agentMessageTools(context),
    ...agentQueueTools(context),
    respond: responseTool(context),
    ...agentActivityTools(context),
  };
}
