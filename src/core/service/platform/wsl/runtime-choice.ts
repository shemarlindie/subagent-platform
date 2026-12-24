import { execFile } from "node:child_process";
import { randomUUID } from "node:crypto";
import { readFileSync } from "node:fs";
import { rename, rm, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { promisify } from "node:util";

import { z } from "zod";

import type { RuntimeChoice } from "../../../shared/about/types.ts";
import { dataDirectory } from "../service/environment.ts";
import { requireDistroSetup } from "./distro-setup.ts";
import { windowsDataEnv } from "./windows-folders.ts";
import { wslDistro } from "./windows-host.ts";
import { wslExecutable } from "./wsl-command.ts";

const storedChoice = z.strictObject({ distro: z.string().trim().min(1) });

/**
 * The file that names the WSL2 distro both plugins run in. It stays in the
 * native Windows data directory, which a service in WSL reaches too.
 */
export const runtimeChoicePath = () =>
  join(process.env[windowsDataEnv] ?? dataDirectory(), "runtime.json");

/** The chosen distro, or undefined for native Windows, the default. */
export function readChosenDistro() {
  let content: string;

  try {
    content = readFileSync(runtimeChoicePath(), "utf8");
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === "ENOENT") return undefined;

    throw error;
  }

  try {
    return storedChoice.parse(JSON.parse(content)).distro;
  } catch (error) {
    throw new Error("The file that chooses the WSL distro is not valid.", {
      cause: error,
    });
  }
}

/** The version 2 distros in `wsl.exe --list --verbose` output. */
export const wsl2Distros = (output: string) =>
  output.split(/\r?\n/).flatMap((line) => {
    // The default distro has a star. The headings and states are translated.
    const [, name, version] =
      line.match(/^[* ] (\S.*?)\s{2,}\S.*\s(\d+)\s*$/) ?? [];

    return name && version === "2" ? [name] : [];
  });

/** From inside a distro, only that one is offered. Windows lists the others. */
async function availableDistros() {
  const current = wslDistro();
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

/** Where the plugin runs after the hosts restart, and the distros to choose from. */
export const runtimeChoice = async (): Promise<RuntimeChoice> => ({
  distro: readChosenDistro() ?? null,
  distros: await availableDistros(),
});

/** Saves an available distro that is ready for the plugin, or null for Windows. */
export async function chooseRuntime(
  distro: string | null,
): Promise<RuntimeChoice> {
  const distros = await availableDistros();
  const path = runtimeChoicePath();

  if (distro === null) {
    await rm(path, { force: true });
  } else {
    if (!distros.includes(distro)) {
      throw new Error(`${distro} is not an installed WSL2 distro.`);
    }

    // A distro that isn't ready would leave no panel to switch back from.
    if (!wslDistro()) await requireDistroSetup(distro);

    // A proxy that starts now must not read a partly written file.
    const temporary = `${path}.${randomUUID()}.tmp`;
    await writeFile(temporary, JSON.stringify({ distro }));
    await rename(temporary, path);
  }

  return { distro, distros };
}
