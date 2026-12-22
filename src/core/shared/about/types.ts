import type { ProviderReadiness } from "../providers/types.ts";

export interface ProviderUpgradeInfo {
  installation: string;
  /** Only provided when the command targets the detected installation. */
  command?: string;
  note: string;
}

export interface ExtensionBuildInfo {
  version: string;
  /** UTC build timestamp captured by the bundler. Absent for source runs. */
  built_at?: string;
  commit?: string;
  dirty?: boolean;
  sdks: { name: string; version: string }[];
}

export interface AboutInfo {
  build: ExtensionBuildInfo;
  installation: "checkout" | "package";
  runtime: {
    node: string;
    platform: string;
    arch: string;
    launcher: string;
    data_directory: string;
    /** The WSL distro the service runs in, when it does. */
    wsl_distro?: string;
  };
  providers: Record<string, ProviderAbout>;
}

/** Where the service of a Windows PC runs now. */
export interface ActiveRuntime {
  /** A WSL2 distro, or null for Windows. */
  distro: string | null;
}

/** Where the plugin runs after the hosts restart. */
export interface RuntimeChoice {
  /** The chosen WSL2 distro, or null for Windows. */
  distro: string | null;
  /** The distros to choose from. */
  distros: string[];
}

export interface ProviderAbout {
  displayName: string;
  cliName: string;
  readiness: ProviderReadiness;
  recommended?: { version: string; behind: boolean };
  upgrade?: ProviderUpgradeInfo;
  updateUrl?: string;
  /** The command that signs in, when the CLI says no one is signed in. */
  sign_in_command?: string;
}
