import type { RuntimeChoice } from "../../../core/shared/about/types.ts";

export const RUNTIME_TITLE = "Runtime";

/** The section has no setting rows, so search matches its title and these. */
export const RUNTIME_KEYWORDS = `${RUNTIME_TITLE} runs in WSL WSL2 Windows Linux distro service`;

/** The option value for native Windows. No distro can have an empty name. */
export const WINDOWS = "";

export const runtimeLabel = (distro?: string | null) =>
  distro ? `${distro} (WSL2)` : "Windows";

/**
 * The control for where the plugin runs. It shows the current place until the
 * choice loads, and its help says when a change needs a restart.
 */
export function runtimeField(
  choice: RuntimeChoice | undefined,
  active: string | null,
) {
  const { distro, distros } = choice ?? { distro: active, distros: [] };
  const value = distro ?? WINDOWS;

  return {
    label: "Runs in",
    value,
    options: [...new Set([WINDOWS, ...distros, value])].map((option) => ({
      value: option,
      label: runtimeLabel(option),
    })),
    help:
      distro === active
        ? "Windows and each distro keep their own tasks, settings and sign-ins."
        : `Restart Codex and Claude Code to switch to ${runtimeLabel(distro)}.`,
  };
}
