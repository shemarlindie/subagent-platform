import { providerName } from "../../../../../panel/features/providers/provider-name.ts";
import {
  dismissUntil,
  hiddenUntilKey,
  signInWarning,
} from "../../../../../panel/features/providers/sign-in-expiry.ts";
import type { Worker } from "../../../../../panel/features/providers/types.ts";
import { Action } from "../../ui/action.tsx";
import { Actions } from "../../ui/actions.tsx";
import { Box } from "../../ui/elements.ts";
import { Notice } from "../../ui/notice.tsx";
import { redrawAt, view } from "../../ui/view.ts";
import { openSettingsPage } from "../settings/settings-page.tsx";
import { inlineCode, readinessMessage } from "./readiness-message.tsx";

/** Says when a worker's sign-in ends, until the user hides it for a day. */
function SignInNotice({ worker }: { worker: Worker }) {
  const { storage, host, state } = view();
  const key = hiddenUntilKey(worker.provider);

  const { next, notice } = signInWarning(
    worker,
    Number(storage.getItem(key)) || 0,
    state.host,
  );

  if (next !== undefined) redrawAt(next);
  if (!notice) return null;

  return (
    <Notice
      tone="warning"
      message={[
        `${notice.message} `,
        inlineCode(notice.command),
        " in a terminal to sign in again.",
      ]}
      dismiss={{
        id: `sign-in-dismiss-${worker.provider}`,
        onPress: () => {
          storage.setItem(key, String(dismissUntil()));
          host.redraw();
        },
      }}
    />
  );
}

/** A worker that can't start tasks, with how to look into it and check again. */
function Unready({ worker }: { worker: Worker }) {
  const { controller, state } = view();
  const { provider, readiness } = worker;
  if (readiness?.ready !== false) return null;

  return (
    <Notice
      tone="error"
      heading={`${providerName(provider, state.workers)} can't start tasks`}
      message={readinessMessage(readiness)}
    >
      <Actions>
        <Action
          id={`worker-diagnostics-${provider}`}
          label="Diagnostics"
          quiet
          disabled={state.busy || Boolean(state.dialog)}
          onPress={() => openSettingsPage("about")}
        />
        <Action
          id={`worker-check-${provider}`}
          label="Check again"
          disabled={!state.connected}
          onPress={() =>
            controller.run(() => controller.workerReads.refresh(true))
          }
        />
      </Actions>
    </Notice>
  );
}

/** Which workers can't start tasks, and which sign-ins end soon. */
export function WorkerNotices() {
  const { workers } = view().state;

  return (
    <Box flexDirection="column">
      {workers.map((worker) => (
        <Unready worker={worker} />
      ))}
      {workers.map((worker) => (
        <SignInNotice worker={worker} />
      ))}
    </Box>
  );
}
