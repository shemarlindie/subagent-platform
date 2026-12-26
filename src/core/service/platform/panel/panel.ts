import { RESOURCE_MIME_TYPE } from "@modelcontextprotocol/ext-apps/server";
import { z } from "zod";

import { panelOutputSchema } from "../../../shared/panel/panel-contract.generated.ts";
import {
  openingListProject,
  type PanelOutput,
} from "../../../shared/panel/panel-contract.ts";
import { reviewableProject } from "../../../shared/projects/project-review.ts";
import type { PanelTaskList } from "../../../shared/tasks/task-list.ts";
import type { TaskFilters } from "../../features/tasks/storage/task-rows.ts";
import type { HostPanel } from "../host/host-adapter.ts";
import { productGlyphIcons } from "../server/product-glyph.ts";
import { panelContextInput, type PanelContextInput } from "./panel-context.ts";
import { preloadPanelHtml, readPanelHtml } from "./panel-html.ts";

/** The panel's tools and resource, named and annotated by the host. */
export function delegationPanel(
  host: HostPanel,
  htmlPath: string,
  initialTasks: ((filters: TaskFilters) => PanelTaskList) | undefined,
  context: (args: PanelContextInput) => Promise<PanelOutput>,
) {
  preloadPanelHtml(htmlPath);

  // Host metadata comes first in each `_meta`, so it can't replace the core
  // `ui` entry.
  const resourceMeta = {
    ...host.resourceMeta,
    ui: { csp: { connectDomains: [], resourceDomains: [] } },
  };

  const panel = {
    name: host.name,
    uri: host.uri,
    tool: {
      description:
        "Open the Delegated Work panel beside this chat when the host supports it. Pass task_id to show an existing task, or an approved repository and revision to prefill New task. Pass review_project to show a folder for approval. Request one folder at a time. Wait for the user to approve and request a retry.",
      title: "Delegated Work",
      icons: productGlyphIcons,
      inputSchema: panelContextInput.extend({
        review_project: z.string().optional(),
      }),
      outputSchema: panelOutputSchema,
      annotations: { readOnlyHint: true, openWorldHint: false },
      _meta: { ...host.toolMeta, ui: { resourceUri: host.uri } },
    },
    open: async ({
      review_project,
      ...args
    }: PanelContextInput & { review_project?: string }) => {
      if (review_project !== undefined) {
        if (!reviewableProject(review_project)) {
          throw new Error(
            "Use the exact, printable absolute path from start_task.",
          );
        }

        if (
          args.task_id !== undefined ||
          args.repository !== undefined ||
          args.revision !== undefined
        ) {
          throw new Error("Pass review_project on its own.");
        }
      }

      const resolved = await context(args);

      // A task the host opens stays listed even when it's archived.
      const selected = resolved.panel_selection?.task_id;

      return {
        content: [
          {
            type: "text" as const,
            text: review_project
              ? "Project approval requested. Wait for the user to approve and ask you to retry."
              : "Delegated Work ready. Use list_tasks to retrieve tasks.",
          },
        ],
        structuredContent: {
          conversation_id: resolved.panel_scope.conversation_id,
          ...resolved,
          ...(review_project && { review_project }),
          ...(initialTasks
            ? initialTasks({
                conversation: resolved.panel_scope.conversation_id ?? undefined,
                project: openingListProject(resolved.panel_scope),
                archived: "exclude",
                include: selected ? [selected] : [],
              })
            : {}),
        },
        _meta: { conversation_id: resolved.panel_scope.conversation_id },
      };
    },
    title: "Delegated Work",
    // The panel uses the authenticated bridge; no browser credentials are needed.
    resource: {
      description:
        "Embedded Delegated Work app using the portable MCP Apps bridge",
      mimeType: RESOURCE_MIME_TYPE,
      _meta: resourceMeta,
    },
    read: async () => ({
      contents: [
        {
          uri: host.uri,
          mimeType: RESOURCE_MIME_TYPE,
          text: await readPanelHtml(htmlPath),
          _meta: resourceMeta,
        },
      ],
    }),
  };

  return {
    ...panel,
    // Global and thread entrypoints both launch with empty arguments. Give
    // global launches their own tool so ambient chat/cwd hints cannot scope it.
    global: {
      name: host.globalName,
      tool: {
        ...panel.tool,
        description:
          "Open Delegated Work across all projects and conversations.",
        inputSchema: z.strictObject({}),
        _meta: {
          ...host.globalToolMeta,
          ui: { resourceUri: host.uri, visibility: ["app"] },
        },
      },
      open: () => panel.open({ conversation_id: null }),
    },
  };
}
