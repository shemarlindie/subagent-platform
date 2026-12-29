import { memo } from "react";
import { useWatch, type UseFormReturn } from "react-hook-form";

import { Field } from "../../../shared/forms/fields.tsx";
import { FormSelect } from "../../../shared/forms/form-select.tsx";
import { pendingPlaceholder, type DelegateValues } from "../delegate-values.ts";

interface WorkspaceFieldProps {
  form: UseFormReturn<DelegateValues>;
  settingsReady?: boolean;
  settingsLoading?: boolean;
  savedStrategy: string;
}

export const WorkspaceField = memo(function WorkspaceField({
  form: { control },
  settingsReady = true,
  settingsLoading = false,
  savedStrategy,
}: WorkspaceFieldProps) {
  const value = useWatch({ control, name: "workspace_strategy" });
  const unresolved = !settingsReady && !value;

  return (
    <Field id="workspace-strategy" label="Workspace">
      <FormSelect
        control={control}
        name="workspace_strategy"
        id="workspace-strategy"
        label="Workspace"
        disabled={!settingsReady}
        loading={settingsLoading && unresolved}
        loadingLabel="Loading workspace default"
        placeholder={
          unresolved ? pendingPlaceholder(settingsLoading) : undefined
        }
        options={[
          ...(settingsReady
            ? [
                {
                  value: "",
                  label:
                    savedStrategy === "worktree"
                      ? "Default (worktree)"
                      : "Default (project folder)",
                },
              ]
            : []),
          { value: "worktree", label: "Isolated worktree" },
          {
            value: "current_repo",
            label: "Project folder (uncommitted changes)",
          },
        ]}
      />
    </Field>
  );
});
