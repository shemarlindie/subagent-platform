import { hash } from "node:crypto";
import { mkdir, readFile, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { setTimeout as delay } from "node:timers/promises";

const tag = "v2.1.358";
const sha256 = "nD6nbR5NlRgn8YVefiTjGZ/XWDwQTXtHggzSNovAFqg=";
const url = `https://raw.githubusercontent.com/anthropics/claude-code/${tag}/mods/types/claude-code.d.ts`;
const ATTEMPTS = 4;

function verify(types) {
  const digest = hash("sha256", types, "base64");
  if (digest !== sha256) throw new Error(`Unexpected SHA-256 ${digest}`);

  return types;
}

async function download() {
  for (let attempt = 1; ; attempt++) {
    try {
      const response = await fetch(url);
      // Fetch's integrity option would report a server error as a mismatch.
      if (!response.ok) throw new Error(`HTTP ${response.status}`);

      return verify(await response.bytes());
    } catch (error) {
      const failure = `Claude Code types download ${attempt} of ${ATTEMPTS} failed`;
      if (attempt === ATTEMPTS) throw new Error(failure, { cause: error });
      console.warn(`${failure}, retrying:`, error);
      await delay(attempt * 2000);
    }
  }
}

/** setup-node restores npm's cache before npm ci replaces node_modules. */
async function loadTypes() {
  const cache = process.env.npm_config_cache;
  if (!cache) return download();

  const folder = join(cache, "subagent-platform");
  const file = join(folder, `claude-code-${tag}.d.ts`);

  try {
    return verify(await readFile(file));
  } catch {
    // Treat unreadable or damaged entries as cache misses.
  }

  const types = await download();

  try {
    await mkdir(folder, { recursive: true });
    await writeFile(file, types);
  } catch (error) {
    console.warn("Could not cache Claude Code types", error);
  }

  return types;
}

const types = await loadTypes();
await mkdir("node_modules/.cache", { recursive: true });
await writeFile("node_modules/.cache/claude-code.d.ts", types);
