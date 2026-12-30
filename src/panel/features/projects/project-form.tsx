import { useLayoutEffect, useState } from "react";
import { useWatch } from "react-hook-form";

import { maxPathLength } from "../../../core/shared/filesystem/path-limit.ts";
import {
  useController,
  useSnapshot,
} from "../../app/state/controller-context.tsx";
import type { ProjectDialog } from "../../app/state/types.ts";
import { Button } from "../../shared/components/button/button.tsx";
import { defineDialog } from "../../shared/dialogs/dialog-definition.ts";
import { DialogForm } from "../../shared/forms/dialog-form.tsx";
import { Field } from "../../shared/forms/fields.tsx";
import { usePersistedDialogForm } from "../../shared/forms/use-persisted-dialog-form.ts";

interface ProjectFormProps {
  dialog: ProjectDialog;
}

function ProjectForm({ dialog }: ProjectFormProps) {
  const controller = useController();
  const { busy, formError } = useSnapshot(["busy", "formError"]);

  const { control, register, handleSubmit, setValue, setFocus } =
    usePersistedDialogForm(dialog.kind, {
      repository: dialog.repository ?? "",
    });

  const hasPath = useWatch({ control, name: "repository", compute: Boolean });
  const [browsing, setBrowsing] = useState(false);

  useLayoutEffect(() => {
    if (formError && !busy && !browsing) setFocus("repository");
  }, [formError, busy, browsing, setFocus]);

  async function browse() {
    setBrowsing(true);
    const path = await controller.projects.browse("project");
    if (path) setValue("repository", path);
    setBrowsing(false);
  }

  return (
    <DialogForm
      submitLabel="Add project"
      disabled={browsing || !hasPath}
      onSubmit={controller.handle(
        handleSubmit(({ repository }) => {
          if (browsing) return;

          return controller.projects.register(repository);
        }),
      )}
    >
      <p className="form-note">
        Adding a main checkout also allows tasks in its linked Git worktrees,
        even outside this folder. Enter a path or browse on the service host.
      </p>
      <Field id="project-repository" label="Folder path">
        <div className="project-path-entry">
          <input
            id="project-repository"
            {...register("repository")}
            placeholder="/absolute/path/to/folder"
            required
            maxLength={maxPathLength}
            disabled={busy || browsing}
          />
          <Button
            disabled={busy || browsing}
            focusableWhenDisabled
            onClick={() => void browse()}
          >
            {browsing ? "Choosing…" : "Browse…"}
          </Button>
        </div>
      </Field>
    </DialogForm>
  );
}

export const projectDialog = defineDialog<"project">({
  title: () => "Add project",
  initialFocus: (popup) =>
    popup?.querySelector<HTMLInputElement>("#project-repository") ?? null,
  render: (dialog) => <ProjectForm dialog={dialog} />,
});
