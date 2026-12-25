import { createHash } from "node:crypto";
import { mkdir, writeFile } from "node:fs/promises";
import { setTimeout as delay } from "node:timers/promises";

const tag = "v2.1.358";
const sha256 = "nD6nbR5NlRgn8YVefiTjGZ/XWDwQTXtHggzSNovAFqg=";
const url = `https://raw.githubusercontent.com/anthropics/claude-code/${tag}/mods/types/claude-code.d.ts`;
const ATTEMPTS = 4;

/**
 * Checks the status, then the digest. Fetch's `integrity` option would report a
 * server error as a mismatch.
 */
async function download() {
  const response = await fetch(url);
  if (!response.ok) throw new Error(`HTTP ${response.status}`);
  const types = await response.bytes();
  const digest = createHash("sha256").update(types).digest("base64");
  if (digest !== sha256) throw new Error(`Unexpected SHA-256 ${digest}`);

  return types;
}

async function downloadWithRetries() {
  for (let attempt = 1; ; attempt++) {
    try {
      return await download();
    } catch (error) {
      const failure = `Claude Code types download ${attempt} of ${ATTEMPTS} failed`;
      if (attempt === ATTEMPTS) throw new Error(failure, { cause: error });
      console.warn(`${failure}, retrying:`, error);
      await delay(attempt * 2000);
    }
  }
}

const types = await downloadWithRetries();
await mkdir("node_modules/.cache", { recursive: true });
await writeFile("node_modules/.cache/claude-code.d.ts", types);
