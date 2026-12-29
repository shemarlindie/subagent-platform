import { memo } from "react";
import type { ControllerRenderProps } from "react-hook-form";

import type { DialogReadStatus } from "../../../app/state/types.ts";
import { SelectField } from "../../../shared/components/select/select-field.tsx";
import { Field } from "../../../shared/forms/fields.tsx";
import { pendingPlaceholder, type DelegateValues } from "../delegate-values.ts";

interface WorkspaceFieldProps {
  field: ControllerRenderProps<DelegateValues, "workspace_strategy">;
  value: DelegateValues["workspace_strategy"];
  status: DialogReadStatus;
  savedStrategy: DelegateValues["workspace_strategy"];
}

export const WorkspaceField = memo(function WorkspaceField({
  field,
  value,
  status,
  savedStrategy,
}: WorkspaceFieldProps) {
  const loading = status === "loading";

  return (
    <Field id="workspace-strategy" label="Workspace">
      <SelectField
        name={field.name}
        triggerRef={field.ref}
        onBlur={field.onBlur}
        value={value}
        onValueChange={field.onChange}
        id="workspace-strategy"
        label="Workspace"
        disabled={status !== "ready"}
        loading={loading && !value}
        loadingLabel="Loading workspace default"
        placeholder={!value ? pendingPlaceholder(loading) : undefined}
        options={[
          {
            value: "current_repo",
            label:
              savedStrategy === "current_repo"
                ? "Project folder (default)"
                : "Project folder",
            description: "Includes uncommitted changes.",
          },
          {
            value: "worktree",
            label:
              savedStrategy === "worktree"
                ? "Isolated worktree (default)"
                : "Isolated worktree",
          },
        ]}
      />
    </Field>
  );
});
