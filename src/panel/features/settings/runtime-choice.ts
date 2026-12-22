import type { RuntimeChoice } from "../../../core/shared/about/types.ts";

/** The option value for native Windows. No distro can have an empty name. */
export const WINDOWS = "";

export const runtimeLabel = (distro?: string | null) =>
  distro ? `${distro} (WSL2)` : "Windows";

/** The places to choose from, which include the current one while they load. */
export const runtimeOptions = (choice?: RuntimeChoice, active?: string) =>
  [
    WINDOWS,
    ...new Set([
      ...(choice?.distros ?? []),
      ...[choice?.distro, active].filter((distro) => distro != null),
    ]),
  ].map((value) => ({ value, label: runtimeLabel(value) }));

/** What a choice means, or how a changed one takes effect. */
export const runtimeNote = (choice?: RuntimeChoice, active?: string) =>
  choice && choice.distro !== (active ?? null)
    ? `Restart Codex and Claude Code to switch to ${runtimeLabel(choice.distro)}.`
    : "Windows and each distro keep their own tasks, settings and sign-ins.";
