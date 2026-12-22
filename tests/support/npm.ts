import { dirname, join } from "node:path";

/**
 * The command and arguments that run npm. Under npm or npx, npm's own
 * script runs through this Node, since Windows can't start the npm.cmd shim
 * without a shell. scripts/prepare-release.mjs does the same.
 */
export function npmCommand(args: string[]): [string, string[]] {
  // Direct Node runs (including live qualification) have no npm_execpath.
  const cli =
    process.env.npm_execpath ??
    (process.platform === "win32"
      ? join(dirname(process.execPath), "node_modules/npm/bin/npm-cli.js")
      : undefined);

  return cli?.endsWith(".js")
    ? [process.execPath, [cli, ...args]]
    : ["npm", args];
}
