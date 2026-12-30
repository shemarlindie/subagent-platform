import { inputPresentation } from "../../../../core/shared/providers/input-presentation.ts";
import {
  useController,
  useSnapshot,
} from "../../../app/state/controller-context.tsx";
import { dialogStale } from "../../../app/state/scope-reconciliation.ts";
import type { Task } from "../../../app/state/types.ts";
import { Button } from "../../../shared/components/button/button.tsx";
import {
  defineDialog,
  firstTextField,
} from "../../../shared/dialogs/dialog-definition.ts";
import { DialogForm } from "../../../shared/forms/dialog-form.tsx";
import { Field } from "../../../shared/forms/fields.tsx";
import { usePersistedDialogForm } from "../../../shared/forms/use-persisted-dialog-form.ts";
import { permissionInputDetails } from "./permission-input-details.tsx";
import { permissionResponse } from "./permission-response.ts";

type PermissionFormProps = {
  task: Task;
  request: NonNullable<Task["pending_input"]>;
};

function PermissionForm({ task, request }: PermissionFormProps) {
  const controller = useController();

  const disabled = useSnapshot((state) => state.busy || dialogStale(state));

  const presentation = inputPresentation(request);
  const { description, details } = permissionInputDetails(request);

  const { register, handleSubmit } = usePersistedDialogForm("respond", {
    response: "",
  });

  const decide = (approved: boolean) =>
    controller.handle(
      handleSubmit((values) =>
        controller.submit(async () => {
          await controller.tool(
            "respond",
            permissionResponse(task.id, request.id, approved, values.response),
          );
        }),
      ),
    );

  return (
    <DialogForm
      dismissLabel="Close"
      actions={
        <>
          <Button disabled={disabled} onClick={decide(false)}>
            Deny
          </Button>
          <Button variant="primary" disabled={disabled} onClick={decide(true)}>
            {presentation.approveLabel}
          </Button>
        </>
      }
      onSubmit={(event) => event.preventDefault()}
    >
      <p className="form-note">{presentation.description}</p>
      <p className="form-note">
        Tool: <code>{request.tool}</code>
      </p>
      {presentation.formMessage && (
        <p className="form-note">{presentation.formMessage}</p>
      )}
      {description && <p>{description}</p>}
      {details}
      <Field id="response" label="Message (optional)">
        <textarea id="response" maxLength={20000} {...register("response")} />
      </Field>
    </DialogForm>
  );
}

export const permissionDialog = defineDialog<"respond">({
  title: () => "Review permission request",
  // Worker questions answer inline in Chat instead.
  render: ({ task }) =>
    task.pending_input && (
      <PermissionForm task={task} request={task.pending_input} />
    ),
  initialFocus: firstTextField,
});
