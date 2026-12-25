import { locateClaudeCli } from "../../src/providers/claude/service/configuration/executable.ts";
import { locateCodex } from "../../src/providers/codex/service/configuration/executable.ts";

/** A host's CLI to install with. CI installs both, so a missing one fails there. */
const hostCli = (command: string, path?: string) => ({
  path: path ?? command,
  skip: !path && !process.env.CI,
});

export const codexCli = hostCli(
  "codex",
  process.env.CODEX_BIN ||
    (await locateCodex(process.env, process.platform))?.path,
);

const claude = await locateClaudeCli(process);

export const claudeCli = hostCli(
  "claude",
  "path" in claude ? claude.path : undefined,
);
