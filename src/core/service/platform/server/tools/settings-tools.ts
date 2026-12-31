import { z } from "zod";

import { settingsUpdateOutputSchema } from "../../../features/settings/settings-tool-schemas.ts";
import { tool, type ToolContext } from "./definition.ts";

/** Reads the whole settings document. Only the settings page needs all of it. */
export async function readSettings(
  { c, owner, host }: ToolContext,
  catalog?: "omit" | "display",
) {
  return c.settings.read(
    owner,
    host,
    catalog === "omit"
      ? []
      : await c.availableWorkers(owner, undefined, catalog),
  );
}

/**
 * The agent's tools for the user's delegation defaults. Hosts can load these
 * definitions into every chat, so they leave the fields to the schema
 * get_settings returns. The service validates each read and update.
 */
export function agentSettingsTools(context: ToolContext) {
  const { c, owner, authority, host } = context;

  return {
    get_settings: tool({
      readOnly: true,
      description:
        "Read the user's delegation defaults. values holds the settings. schema gives field types, available choices, and bounds, and marks user-only groups with userOnly: true.",
      schema: z.strictObject({
        catalog: z
          .enum(["omit", "display"])
          .optional()
          .describe(
            "Omit model discovery for saved values alone or use display for available suggestions while lists load.",
          ),
      }),
      outputSchema: z.looseObject({ values: z.looseObject({}) }),
      run: async ({ catalog }) => {
        const { schema, values } = await readSettings(context, catalog);

        return { schema, values };
      },
    }),
    update_settings: tool({
      description:
        "Change task and model defaults. Read get_settings first, then pass a nested partial of its values in set. Groups its schema marks userOnly need the user's settings panel. Omitted settings and existing tasks stay unchanged.",
      schema: z.strictObject({ set: z.unknown().meta({ type: "object" }) }),
      outputSchema: settingsUpdateOutputSchema,
      run: (a) => c.settings.update(owner, a, host, authority),
    }),
  };
}
