import {
  useController,
  useSnapshot,
} from "../../../app/state/controller-context.tsx";
import type { HandoffDialog } from "../../../app/state/types.ts";
import {
  defineDialog,
  firstTextField,
} from "../../../shared/dialogs/dialog-definition.ts";
import { DialogForm } from "../../../shared/forms/dialog-form.tsx";
import { Field } from "../../../shared/forms/fields.tsx";
import { usePersistedDialogForm } from "../../../shared/forms/use-persisted-dialog-form.ts";
import { handoffMessage } from "./handoff-message.ts";

type HandoffFormProps = Pick<HandoffDialog, "task" | "target">;

function footerLabel(canSend: boolean, canCopy: boolean) {
  if (canSend) return "Send to conversation";
  if (canCopy) return "Copy message";

  return "Done";
}

function HandoffForm({ task, target }: HandoffFormProps) {
  const controller = useController();
  const canSend = useSnapshot((state) => state.host.canSend);
  // Without a host to send to, a standalone page falls back to the clipboard.
  const canCopy = !controller.transport.embedded;

  const { register, handleSubmit } = usePersistedDialogForm("handoff", {
    message: handoffMessage(task, target),
  });

  return (
    <DialogForm
      dismissLabel="Close"
      submitLabel={footerLabel(canSend, canCopy)}
      className="handoff-form"
      onSubmit={controller.handle(
        handleSubmit((values) =>
          controller.submit(async () => {
            if (canSend) {
              await controller.transport.send?.(values.message);
            } else if (canCopy) {
              await navigator.clipboard.writeText(values.message);
            }
          }),
        ),
      )}
    >
      {!canSend && !canCopy && (
        <p className="form-note">Select and copy this message into Codex.</p>
      )}
      <Field id="handoff-message" label="Message">
        <textarea
          id="handoff-message"
          rows={12}
          required
          {...register("message", { required: true })}
        />
      </Field>
    </DialogForm>
  );
}

export const handoffDialog = defineDialog<"handoff">({
  title: ({ target }) =>
    target ? "Ask Codex about this reply" : "Bring task to Codex",
  render: ({ task, target }) => <HandoffForm task={task} target={target} />,
  initialFocus: firstTextField,
  restoreFocus: () => document.getElementById("task-menu"),
});
