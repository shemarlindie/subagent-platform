import { readFileSync } from "node:fs";
import { join } from "node:path";

import { z } from "zod";

import { dataDirectory } from "../service/environment.ts";

const runtimeChoice = z.strictObject({ distro: z.string().trim().min(1) });

/** The Windows file that names the WSL2 distro both plugins run in. */
export const runtimeChoicePath = () => join(dataDirectory(), "runtime.json");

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
