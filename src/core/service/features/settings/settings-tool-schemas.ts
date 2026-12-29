/** The read and update contracts of the settings tools. */
import { z } from "zod";

import { sandboxSetupSchema } from "../../../shared/providers/sandbox-setup-contract.generated.ts";
import { settingSectionSchema } from "../../../shared/settings/document-contract.generated.ts";
import {
  settingPaths,
  settingsPatchSchema,
} from "../../../shared/settings/settings-schema.ts";

// Reads leave out a disabled provider's model defaults, so values are loose.
const valuesSchema = z.looseObject({});

// The panel's settings document: field schemas, values, and the groups the
// settings dialog shows, each with a stable ID.
export const settingsReadOutputSchema = z.object({
  // Field types, choices and bounds, which agents read to update settings.
  schema: z.looseObject({
    type: z.literal("object"),
    properties: z.record(z.string(), z.looseObject({})).optional(),
    required: z.array(z.string()).optional(),
  }),
  values: valuesSchema,
  // What each shown setting resets to.
  defaults: valuesSchema,
  // What the settings dialog shows, section by section.
  sections: z.array(settingSectionSchema),
  // What the dialog rebuilds sections from as the user edits values.
  section_input: z.object({
    providers: z.array(z.string()),
    modelProviders: z.array(z.string()),
    unavailableSwitches: z.record(z.string(), z.string()).optional(),
    warnings: z.record(z.string(), z.string()).optional(),
    sandboxSetups: z.record(z.string(), sandboxSetupSchema).optional(),
    catalogs: z.array(z.looseObject({ provider: z.string() })),
  }),
  // Where the service of a Windows PC runs, as a WSL2 distro or null for Windows.
  runtime: z.object({ distro: z.string().nullable() }).optional(),
});

export const settingsUpdateOutputSchema = z.object({ values: valuesSchema });

export const settingsUpdateSchema = () =>
  z.strictObject({
    set: settingsPatchSchema()
      .refine(
        (patch) => settingPaths(patch).length > 0,
        "Set at least one setting",
      )
      .meta({
        description:
          "Nested settings to change, using the paths get_settings returns. Omitted settings stay unchanged.",
        minProperties: 1,
      }),
  });
