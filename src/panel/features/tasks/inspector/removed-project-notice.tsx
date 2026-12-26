import { useLayoutEffect, useRef, useState } from "react";

import { useController } from "../../../app/state/controller-context.tsx";
import type { Task } from "../../../app/state/types.ts";
import { Button } from "../../../shared/components/button/button.tsx";
import { Notice } from "../../../shared/components/notice/notice.tsx";
import { errorMessage } from "../../../shared/utils/error-message.ts";
import { composerMode } from "../chat/chat-model.ts";
import { focusComposer } from "../chat/focus-composer.ts";

type RemovedProjectNoticeProps = { task: Task };

function nextStep(task: Task) {
  if (composerMode(task) === "idle") return "Add it again to continue.";

  return task.queue.length
    ? "The current turn can finish, but queued messages won't start."
    : "The current turn can finish. Add the project again to start another.";
}

/** Offers to add the open task's removed project again. */
export function RemovedProjectNotice({ task }: RemovedProjectNoticeProps) {
  const controller = useController();
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string>();
  const notice = useRef<HTMLDivElement>(null);

  useLayoutEffect(() => {
    const node = notice.current;

    return () => focusComposer(node);
  }, []);

  async function add() {
    setBusy(true);
    setError(undefined);

    try {
      await controller.projects.approveExact(task.repository);
    } catch (failure) {
      setError(errorMessage(failure));
    } finally {
      setBusy(false);
    }
  }

  return (
    <Notice
      ref={notice}
      tone="warning"
      message={`This task's project was removed. ${nextStep(task)}`}
      metadata={<code>{task.repository}</code>}
      inlineAction={
        <Button
          disabled={busy}
          focusableWhenDisabled
          aria-busy={busy || undefined}
          onClick={() => void add()}
        >
          {busy ? "Adding…" : "Add project"}
        </Button>
      }
    >
      {error && (
        <p className="form-error" role="alert">
          {error}
        </p>
      )}
    </Notice>
  );
}
