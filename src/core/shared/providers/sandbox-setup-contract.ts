/** A way the user can set up a provider's command sandbox, with its button label. */
export interface SandboxSetupOption {
  value: string;
  label: string;
  /** What the user should know before choosing it. */
  help?: string;
}

/** The setup a provider offers. Each option after the first is for when setup fails. */
export interface SandboxSetup {
  provider: string;
  options: SandboxSetupOption[];
}
