import { Dialog } from "@base-ui/react/dialog";
import { useLayoutEffect, useState } from "react";
import { useForm } from "react-hook-form";

import {
  useController,
  useSnapshot,
} from "../../app/state/controller-context.tsx";
import { Button } from "../../shared/components/button/button.tsx";
import { Field } from "../../shared/forms/fields.tsx";
import { errorMessage } from "../../shared/utils/error-message.ts";

type LoginValues = { token: string };

export function LoginForm() {
  const controller = useController();
  const loginRequired = useSnapshot((state) => state.loginRequired);
  const [error, setError] = useState("");

  const {
    register,
    setFocus,
    handleSubmit,
    reset,
    formState: { isSubmitting },
  } = useForm<LoginValues>({ defaultValues: { token: "" } });

  useLayoutEffect(() => {
    if (error && !isSubmitting) setFocus("token", { shouldSelect: true });
  }, [error, isSubmitting, setFocus]);

  const login = async (values: LoginValues) => {
    try {
      setError("");
      await controller.login(values.token);
      reset();
    } catch (error) {
      setError(errorMessage(error));
    }
  };

  return (
    <Dialog.Root
      open={loginRequired}
      disablePointerDismissal
      onOpenChange={(_open, details) => details.cancel()}
    >
      <Dialog.Portal>
        <Dialog.Backdrop className="dialog-overlay" />
        <Dialog.Popup
          className="dialog"
          id="login"
          aria-describedby="login-note"
        >
          <Dialog.Title>Connect your console</Dialog.Title>
          <form
            id="login-form"
            onSubmit={controller.handle(handleSubmit(login))}
          >
            <div className="dialog-body">
              <Dialog.Description id="login-note">
                Enter the admin token from <code>admin-token</code> in the
                service&apos;s data directory. Your browser receives a
                short-lived session.
              </Dialog.Description>
              <Field id="token" label="Console token">
                <input
                  id="token"
                  type="password"
                  required
                  autoComplete="off"
                  disabled={isSubmitting}
                  {...register("token", { required: true })}
                />
              </Field>
            </div>
            <footer className="form-footer">
              <div id="login-error" className="form-error" role="alert">
                {error}
              </div>
              <Button type="submit" variant="primary" disabled={isSubmitting}>
                Connect
              </Button>
            </footer>
          </form>
        </Dialog.Popup>
      </Dialog.Portal>
    </Dialog.Root>
  );
}
