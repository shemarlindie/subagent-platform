import { execFileSync } from "node:child_process";

/** Advance a disposable checkout without relying on a configured Git identity. */
export function commitEmpty(repository: string, message = "initial") {
  execFileSync("git", [
    "-C",
    repository,
    "-c",
    "user.name=Test",
    "-c",
    "user.email=test@example.invalid",
    "commit",
    "--allow-empty",
    "-qm",
    message,
  ]);
}
