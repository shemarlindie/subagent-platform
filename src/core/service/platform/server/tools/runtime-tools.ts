import { z } from "zod";

import { chooseRuntime, runtimeChoice } from "../../wsl/runtime-choice.ts";
import { tool } from "./definition.ts";

/** The user's choice of where a Windows PC runs the plugin. */
export const runtimeTools = {
  app_get_runtime_choice: tool({
    title: "Check where the plugin will run",
    readOnly: true,
    description:
      "User interface only: where the plugin runs after the next restart, as a WSL2 distro or null for Windows, and the distros to choose from.",
    schema: z.strictObject({}),
    run: runtimeChoice,
  }),
  app_set_runtime_choice: tool({
    title: "Choose where the plugin will run",
    description:
      "User interface only: run the plugin in a listed WSL2 distro, or on Windows for null, from the next restart.",
    schema: z.strictObject({ distro: z.string().nullable() }),
    run: ({ distro }) => chooseRuntime(distro),
  }),
};
