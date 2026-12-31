import { formattedMessage } from "../../../shared/formatted-message.ts";
import type { ProviderReadiness } from "../../../shared/providers/types.ts";
import { wslDistro } from "../../platform/wsl/windows-host.ts";

/**
 * How to sign in with a CLI's command. In WSL it names the distro, as Windows
 * keeps separate sign-ins.
 */
export function signInMessage(signInCommand: string) {
  const distro = wslDistro();

  return formattedMessage(
    "Run ",
    { code: signInCommand },
    `${distro ? ` in ${distro}` : ""}, then recheck.`,
  );
}

/** Readiness for an installed CLI that says it has no sign-in. */
export function signedOutReadiness(
  { details }: ProviderReadiness,
  signInCommand: string,
): ProviderReadiness {
  return {
    ready: false,
    details: { ...details, problem: "signed_out" },
    ...signInMessage(signInCommand),
  };
}
