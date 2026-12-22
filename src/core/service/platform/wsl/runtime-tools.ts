import { execFile } from "node:child_process";
import { rm, writeFile } from "node:fs/promises";
import { promisify } from "node:util";

import { z } from "zod";

import type { RuntimeChoice } from "../../../shared/about/types.ts";
import { tool, type AnyTool } from "../server/tools/definition.ts";
import { requireDistroSetup } from "./distro-setup.ts";
import { readChosenDistro, runtimeChoicePath } from "./runtime-choice.ts";
import { wslPaths } from "./windows-host.ts";
import { wslExecutable } from "./wsl-command.ts";

/** The version 2 distros in `wsl.exe --list --verbose` output. */
export const wsl2Distros = (output: string) =>
  output.split(/\r?\n/).flatMap((line) => {
    // The default distro has a star. The headings and states are translated.
    const [, name, version] =
      line.match(/^[* ] (\S.*?)\s{2,}\S.*\s(\d+)\s*$/) ?? [];

    return name && version === "2" ? [name] : [];
  });

/** From inside a distro, only that one is offered. Windows lists the others. */
async function distros() {
  const current = wslPaths()?.distro;
  if (current) return [current];

  try {
    const { stdout } = await promisify(execFile)(
      wslExecutable,
      ["--list", "--verbose"],
      {
        env: { ...process.env, WSL_UTF8: "1" },
        timeout: 5000,
        windowsHide: true,
      },
    );

    return wsl2Distros(stdout);
  } catch {
    // WSL isn't installed or has no distros.
    return [];
  }
}

const runtimeChoice = async (): Promise<RuntimeChoice> => ({
  distro: readChosenDistro() ?? null,
  distros: await distros(),
});

/**
 * The user's choice between Windows and a WSL2 distro. Each proxy runs these
 * itself, because a client of the shared service may have started it elsewhere.
 */
export const runtimeTools = (entry: string): Record<string, AnyTool> => ({
  app_get_runtime_choice: tool({
    readOnly: true,
    userOnly: true,
    description:
      "User interface only: where the plugin runs after the next restart, as a WSL2 distro or null for Windows, and the distros to choose from.",
    schema: z.strictObject({}),
    run: runtimeChoice,
  }),
  app_set_runtime_choice: tool({
    userOnly: true,
    description:
      "User interface only: run the plugin in a listed WSL2 distro, or on Windows for null, from the next restart.",
    schema: z.strictObject({ distro: z.string().nullable() }),
    run: async ({ distro }) => {
      if (distro === null) {
        await rm(runtimeChoicePath(), { force: true });
      } else {
        if (!(await distros()).includes(distro)) {
          throw new Error(`${distro} is not an installed WSL2 distro.`);
        }

        // A distro that isn't ready would leave no panel to switch back from.
        if (!wslPaths()) await requireDistroSetup(distro, entry);
        await writeFile(runtimeChoicePath(), JSON.stringify({ distro }));
      }

      return runtimeChoice();
    },
  }),
});
