import { useWatch, type Control } from "react-hook-form";

import { SandboxSetupButtons } from "../../providers/sandbox-setup-buttons.tsx";
import type { DelegateValues } from "../delegate-values.ts";
import type { TaskWorker } from "../delegation.ts";
import { sandboxWarning } from "../task-permission.ts";

interface SandboxWarningProps {
  control: Control<DelegateValues>;
  worker: TaskWorker;
  /** Saved settings, which name the mode "Use extension setting" runs. */
  defaults?: unknown;
}

/** Warns when the chosen permission needs a sandbox the worker doesn't have. */
export function SandboxWarning({
  control,
  worker,
  defaults,
}: SandboxWarningProps) {
  const mode = useWatch({ control, name: "permission_mode" });
  const shown = sandboxWarning(worker, mode, defaults);
  if (!shown) return null;

  return (
    <>
      <p className="help warn">{shown.warning}</p>
      <SandboxSetupButtons setup={shown.setup} />
    </>
  );
}
