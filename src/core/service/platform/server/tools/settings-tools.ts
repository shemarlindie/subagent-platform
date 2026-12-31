import { z } from "zod";

import {
  settingsReadOutputSchema,
  settingsUpdateOutputSchema,
  settingsUpdateSchema,
} from "../../../features/settings/settings-tool-schemas.ts";
import { tool, type ToolContext } from "./definition.ts";

/** The agent's tools for the user's delegation defaults. */
export function agentSettingsTools({ c, owner, authority, host }: ToolContext) {
  return {
    get_settings: tool({
      readOnly: true,
      description:
        "Read the user's delegation defaults. The schema marks user-only groups with userOnly: true.",
      schema: z.strictObject({
        catalog: z
          .enum(["omit", "display"])
          .optional()
          .describe(
            "Omit model discovery for saved values alone or use display for available suggestions while lists load.",
          ),
      }),
      outputSchema: settingsReadOutputSchema,
      run: async ({ catalog }) =>
        c.settings.read(
          owner,
          host,
          catalog === "omit"
            ? []
            : await c.availableWorkers(owner, undefined, catalog),
        ),
    }),
    update_settings: tool({
      description:
        "Change task and model defaults with a nested partial of get_settings values. Groups marked userOnly (profiles, approvals, projects and providers) need the user's settings panel. Omitted settings and existing tasks stay unchanged.",
      schema: settingsUpdateSchema(),
      outputSchema: settingsUpdateOutputSchema,
      run: (a) => c.settings.update(owner, a, host, authority),
    }),
  };
}
