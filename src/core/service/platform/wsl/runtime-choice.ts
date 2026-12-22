import { readFileSync } from "node:fs";
import { join } from "node:path";

import { z } from "zod";

import { dataDirectory } from "../service/environment.ts";
import { windowsDataEnv } from "./windows-folders.ts";

const runtimeChoice = z.strictObject({ distro: z.string().trim().min(1) });

/**
 * The file that names the WSL2 distro both plugins run in. It stays in the
 * native Windows data directory, which a proxy in WSL reaches too.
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
    return runtimeChoice.parse(JSON.parse(content)).distro;
  } catch (error) {
    throw new Error("The file that chooses the WSL distro is not valid.", {
      cause: error,
    });
  }
}
