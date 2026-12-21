import { randomBytes } from "node:crypto";
import {
  chmodSync,
  readFileSync,
  renameSync,
  rmSync,
  writeFileSync,
} from "node:fs";
import { join } from "node:path";

import { setting } from "./environment.ts";
import { createPrivateWindowsEntry } from "./private-storage.ts";

// Generated tokens are 43 characters; overrides must be comparably unguessable.
const minimumTokenLength = 32;

/** The file that holds the generated admin token. */
export const adminTokenPath = (data: string) => join(data, "admin-token");

// Replace even an older token that inherited wider permissions.
function writeWindowsToken(path: string, token: string) {
  const temporary = path + "." + randomBytes(16).toString("hex");

  createPrivateWindowsEntry(temporary, "file");

  try {
    writeFileSync(temporary, token, { flag: "r+" });
    renameSync(temporary, path);
  } finally {
    rmSync(temporary, { force: true });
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
  let token: string | undefined;

  try {
    token = readFileSync(path, "utf8").trim();
  } catch {}

  const value = token || randomBytes(32).toString("base64url");

  if (process.platform === "win32") {
    writeWindowsToken(path, value);
  } else {
    if (!token) writeFileSync(path, value, { mode: 0o600 });
    chmodSync(path, 0o600);
  }

  return value;
}
