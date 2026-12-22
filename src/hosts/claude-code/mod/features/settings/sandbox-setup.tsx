import type { SandboxSetup } from "../../../../../core/shared/providers/sandbox-setup-contract.ts";
import { setupButtons } from "../../../../../panel/features/providers/sandbox-setup-actions.ts";
import { Action } from "../../ui/action.tsx";
import { Actions } from "../../ui/actions.tsx";
import { Box } from "../../ui/elements.ts";
import { Failure, Help } from "../../ui/feedback.tsx";
import { view } from "../../ui/view.ts";

/** The buttons that fix a sandbox warning, and why the last setup failed. */
export function SandboxSetupButtons({ setup }: { setup: SandboxSetup }) {
  const { controller } = view();
  const status = controller.getSnapshot().sandboxSetup[setup.provider];
  const buttons = setupButtons(setup, status);

  return (
    <Box flexDirection="column">
      {status?.error && (
        <Failure>{`Sandbox setup failed: ${status.error}`}</Failure>
      )}
      <Actions>
        {buttons.map(({ value, label }) => (
          <Action
            key={value}
            id={`sandbox-setup-${value}`}
            label={label}
            disabled={status?.running}
            onPress={() => controller.sandboxSetup.start(setup.provider, value)}
          />
        ))}
      </Actions>
      {buttons.map(
        ({ value, help }) => help && <Help key={value}>{help}</Help>,
      )}
    </Box>
  );
}
