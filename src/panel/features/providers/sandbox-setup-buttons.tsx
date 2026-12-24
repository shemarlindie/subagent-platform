import type { SandboxSetup } from "../../../core/shared/providers/sandbox-setup-contract.ts";
import {
  useController,
  useSnapshot,
} from "../../app/state/controller-context.tsx";
import { Button } from "../../shared/components/button/button.tsx";
import { setupButtons } from "./sandbox-setup-actions.ts";

interface SandboxSetupButtonsProps {
  setup: SandboxSetup;
  /** Continues the warning's paragraph with text buttons, without the options' help. */
  inline?: boolean;
}

/** The buttons that fix a sandbox warning, and why the last setup failed. */
export function SandboxSetupButtons({
  setup,
  inline = false,
}: SandboxSetupButtonsProps) {
  const controller = useController();
  const status = useSnapshot((state) => state.sandboxSetup[setup.provider]);
  const buttons = setupButtons(setup, status);
  const look = inline ? ({ variant: "text", underline: true } as const) : {};
  const Message = inline ? "span" : "p";
  const Actions = inline ? "span" : "div";

  return (
    <>
      {status?.error && (
        <Message className="help warn" role="alert">
          Sandbox setup failed: {status.error}{" "}
        </Message>
      )}
      <Actions className={inline ? "sandbox-setup-inline" : "sandbox-setup"}>
        {buttons.map(({ value, label }) => (
          <Button
            key={value}
            {...look}
            disabled={status?.running}
            focusableWhenDisabled
            onClick={() =>
              controller.run(() =>
                controller.sandboxSetup.start(setup.provider, value),
              )
            }
          >
            {label}
          </Button>
        ))}
      </Actions>
      {!inline &&
        buttons.map(
          ({ value, help }) =>
            help && (
              <p key={value} className="help">
                {help}
              </p>
            ),
        )}
    </>
  );
}
