import type { SandboxSetup } from "../../../core/shared/providers/sandbox-setup-contract.ts";
import {
  useController,
  useSnapshot,
} from "../../app/state/controller-context.tsx";
import { Button } from "../../shared/components/button/button.tsx";
import { setupButtons } from "./sandbox-setup-actions.ts";

/** The buttons that fix a sandbox warning, and why the last setup failed. */
export function SandboxSetupButtons({ setup }: { setup: SandboxSetup }) {
  const controller = useController();
  const status = useSnapshot((state) => state.sandboxSetup[setup.provider]);

  return (
    <>
      {status?.error && (
        <p className="help warn" role="alert">
          Sandbox setup failed: {status.error}
        </p>
      )}
      <div className="sandbox-setup">
        {setupButtons(setup, status).map(({ value, label }) => (
          <Button
            key={value}
            disabled={status?.running}
            onClick={() =>
              controller.run(() =>
                controller.sandboxSetup.start(setup.provider, value),
              )
            }
          >
            {label}
          </Button>
        ))}
      </div>
    </>
  );
}
