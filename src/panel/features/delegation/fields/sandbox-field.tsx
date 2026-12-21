import { useController, type Control } from "react-hook-form";

import type { ProviderMetadata } from "../../../../core/shared/providers/metadata.ts";
import { Button } from "../../../shared/components/button/button.tsx";
import { FormSwitch } from "../../../shared/forms/form-switch.tsx";
import type { DelegateValues } from "../delegate-values.ts";

interface SandboxFieldProps {
  control: Control<DelegateValues>;
  /** The worker's native permissions, which may offer a sandbox toggle. */
  permissions: ProviderMetadata["nativePermissions"];
  /** The worker isn't known yet. */
  unresolved: boolean;
  disabled: boolean;
  loading: boolean;
}

/** Turns the worker's Bash sandbox on or off for the task, inline beside its mode. */
export function SandboxField({
  control,
  permissions,
  unresolved,
  disabled,
  loading,
}: SandboxFieldProps) {
  const sandbox = permissions?.sandbox;
  const { field } = useController({ control, name: "sandbox" });
  if (!sandbox && !unresolved) return null;
  const reason = sandbox?.unavailable;
  const required = field.value === "on";

  return (
    <>
      <div className="sandbox-toggle">
        <FormSwitch
          id="sandbox"
          label="Bash sandbox"
          title={reason ?? sandbox?.help}
          checked={!reason && required}
          onCheckedChange={(checked) => field.onChange(checked ? "on" : "off")}
          onBlur={field.onBlur}
          describedBy={sandbox ? "sandbox-help" : undefined}
          disabled={disabled || !!reason}
          loading={loading}
        />
      </div>
      {sandbox && (
        <span
          id="sandbox-help"
          className={reason ? "help" : undefined}
          hidden={!reason}
        >
          {reason ?? sandbox.help}
          {reason && required && (
            <>
              {" "}
              This task still requires the sandbox.{" "}
              <Button
                variant="text"
                underline
                disabled={disabled || loading}
                onClick={() => field.onChange("off")}
              >
                Remove requirement for this task
              </Button>
            </>
          )}
        </span>
      )}
    </>
  );
}
