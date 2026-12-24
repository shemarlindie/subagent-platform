import { randomBytes } from "node:crypto";
import { readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";

import { setting } from "./environment.ts";
import { ensurePrivateFile } from "./private-storage.ts";

// Generated tokens are 43 characters; overrides must be comparably unguessable.
const minimumTokenLength = 32;

/** The file that holds the generated admin token. */
export const adminTokenPath = (data: string) => join(data, "admin-token");

/** The stored token, or an empty string when the file is missing or blank. */
export function storedToken(path: string) {
  try {
    return readFileSync(path, "utf8").trim();
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === "ENOENT") return "";
    throw error;
  }
}

export function adminToken(data: string, env = process.env) {
  const override = setting("TOKEN", env);

  if (override !== undefined) {
    if (override.length < minimumTokenLength) {
      throw new Error(
        `SUBAGENT_PLATFORM_TOKEN must be at least ${minimumTokenLength} characters`,
      );
    }

    return override;
  }

  const path = adminTokenPath(data);
  const stored = storedToken(path);

  // An existing file can have wider permissions, so restrict it before writing.
  ensurePrivateFile(path);
  if (stored) return stored;

  const token = randomBytes(32).toString("base64url");
  writeFileSync(path, token);

  return token;
}
