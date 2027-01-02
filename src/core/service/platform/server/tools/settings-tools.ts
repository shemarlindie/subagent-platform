import { z } from "zod";

import { tool, type ToolContext } from "./definition.ts";

const updateInput = z.strictObject({
  set: z.unknown().meta({ type: "object" }),
});

const outputSchema = z.looseObject({ values: z.looseObject({}) });

async function readSettings(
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
 * get_settings returns. The service validates each update.
 */
export function agentSettingsTools(context: ToolContext) {
  const { c, owner, authority, host } = context;

  return {
    get_settings: tool({
      title: "Read settings",
      additional: true,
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
      outputSchema,
      run: async ({ catalog }) => {
        const { schema, values } = await readSettings(context, catalog);

        return { schema, values };
      },
    }),
    update_settings: tool({
      title: "Change settings",
      additional: true,
      description:
        "Change task and model defaults. Read get_settings first, then pass a nested partial of its values in set. Groups its schema marks userOnly need the user's settings panel. Omitted settings and existing tasks stay unchanged.",
      schema: updateInput,
      outputSchema,
      run: (a) => c.settings.update(owner, a, host, authority),
    }),
  };
}

/** App-only tools for the settings page and the panel's own controls. */
export function settingsTools(context: ToolContext) {
  const { c, owner, host } = context;

  return {
    app_get_settings: tool({
      title: "Read settings in panel",
      readOnly: true,
      description:
        "User interface only: read the settings document, with the settings page's sections and each setting's default.",
      schema: z.strictObject({}),
      outputSchema,
      run: () => readSettings(context, "display"),
    }),
    app_update_settings: tool({
      title: "Change settings from panel",
      description:
        "User interface only: save delegation defaults, including native permission mode and approval decision maker.",
      schema: updateInput,
      outputSchema,
      run: (a) => c.settings.update(owner, a, host),
    }),
  };
}
