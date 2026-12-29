import { useWatch, type UseFormReturn } from "react-hook-form";

import type { ProviderMetadata } from "../../../../core/shared/providers/metadata.ts";
import { FormSwitch } from "../../../shared/forms/form-switch.tsx";
import type { DelegateValues } from "../delegate-values.ts";

interface SandboxFieldProps {
  form: UseFormReturn<DelegateValues>;
  /** The worker's native permissions, which may offer a sandbox toggle. */
  permissions: ProviderMetadata["nativePermissions"];
  /** The worker isn't known yet. */
  unresolved: boolean;
  disabled: boolean;
  loading: boolean;
}

/** Turns the worker's Bash sandbox on or off for the task, inline beside its mode. */
export function SandboxField({
  form: { control, setValue },
  permissions,
  unresolved,
  disabled,
  loading,
}: SandboxFieldProps) {
  const sandbox = permissions?.sandbox;
  const required = useWatch({ control, name: "sandbox" }) === "on";
  if (!sandbox && !unresolved) return null;
  const reason = sandbox?.unavailable;

  return (
    <>
      <div className="sandbox-toggle">
        <FormSwitch
          id="sandbox"
          label="Bash sandbox"
          title={reason ?? sandbox?.help}
          checked={required}
          onCheckedChange={(checked) =>
            setValue("sandbox", checked ? "on" : "off", {
              shouldTouch: true,
              shouldDirty: true,
            })
          }
          describedBy={sandbox ? "sandbox-help" : undefined}
          disabled={disabled || (!!reason && !required)}
          loading={loading}
        />
      </div>
      {sandbox && (
        <span
          id="sandbox-help"
          className={required ? "help warn" : "help"}
          hidden={!reason}
        >
          {reason ?? sandbox.help}
          {reason && required && " This task can't start while this is on."}
        </span>
      )}
    </>
  );
}
