import { Dialog } from "@base-ui/react/dialog";
import type { ComponentProps, ReactNode } from "react";

import { useSnapshot } from "../../app/state/controller-context.tsx";
import { dialogStale } from "../../app/state/scope-reconciliation.ts";
import { Button } from "../components/button/button.tsx";

type DialogFormProps = ComponentProps<"form"> & {
  /** Omit the submit button when the form supplies its own actions. */
  submitLabel?: string;
  variant?: "primary" | "danger";
  disabled?: boolean;
  dismissLabel?: string;
  /** Other actions, placed before the submit button. */
  actions?: ReactNode;
};

/** Keep the fields in one scroll area, separate from the actions and any submission error. */
export function DialogForm({
  submitLabel,
  variant = "primary",
  disabled = false,
  dismissLabel = "Cancel",
  actions,
  children,
  ...form
}: DialogFormProps) {
  const { formError, busy, stale } = useSnapshot(
    ["formError", "busy"],
    (state) => ({ stale: dialogStale(state) }),
  );

  return (
    <form {...form}>
      <div className="dialog-body">{children}</div>
      <footer className="form-footer">
        {formError && (
          <div id="form-error" className="form-error error" role="alert">
            {formError}
          </div>
        )}
        <Dialog.Close type="button" id="dismiss" disabled={busy}>
          {dismissLabel}
        </Dialog.Close>
        {actions}
        {submitLabel && (
          <Button
            id="submit"
            type="submit"
            variant={variant}
            disabled={busy || stale || disabled}
            focusableWhenDisabled
          >
            {busy ? "Working…" : submitLabel}
          </Button>
        )}
      </footer>
    </form>
  );
}
