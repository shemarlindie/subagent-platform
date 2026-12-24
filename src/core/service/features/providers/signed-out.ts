import { formattedMessage } from "../../../shared/formatted-message.ts";
import type { ProviderReadiness } from "../../../shared/providers/types.ts";
import { wslDistro } from "../../platform/wsl/windows-host.ts";

/**
 * Readiness for an installed CLI that says it has no sign-in, with the command
 * to run. In WSL it names the distro, as Windows keeps separate sign-ins.
 */
export function signedOutReadiness(
  { details }: ProviderReadiness,
  signInCommand: string,
): ProviderReadiness {
  const distro = wslDistro();

  return {
    ready: false,
    details: { ...details, problem: "signed_out" },
    ...formattedMessage(
      "Run ",
      { code: signInCommand },
      `${distro ? ` in ${distro}` : ""}, then recheck.`,
    ),
  };
}
