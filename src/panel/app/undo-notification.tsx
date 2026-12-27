import { Toast } from "@base-ui/react/toast";
import { useEffect } from "react";

import { buttonClass } from "../shared/components/button/button.tsx";
import { Icon } from "../shared/components/icons/icons.tsx";
import { Notice } from "../shared/components/notice/notice.tsx";
import { useController, useSnapshot } from "./state/controller-context.tsx";
import type { UndoNotice } from "./state/undo-history.ts";

/** A warning stays longer so there is time to read what failed. */
const FAILURE_TIMEOUT_MS = 10_000;

type UndoNotificationProps = {
  notice: UndoNotice;
  /** How long a notice that isn't a failure stays. */
  timeout: number;
};

/** The undo toast for one notice, updated in place as notices change. */
export function UndoNotification({ notice, timeout }: UndoNotificationProps) {
  const controller = useController();
  const busy = useSnapshot((state) => state.busy || state.undoPending);
  const { add, toasts } = Toast.useToastManager();

  useEffect(() => {
    // One toast updates in place, keeping focus on its controls.
    add({
      id: "undo",
      title: notice.text,
      timeout: notice.failed ? FAILURE_TIMEOUT_MS : timeout,
      // Announce failures promptly, including partially completed steps.
      priority: notice.failed ? "high" : "low",
      onClose: () => controller.undo.dismiss(notice.id),
    });
  }, [add, controller, notice, timeout]);

  const step = () =>
    controller.run(() =>
      notice.offer === "redo"
        ? controller.undo.redo(notice.steps)
        : controller.undo.undo(notice.steps),
    );

  const failureTone = notice.offer ? "warning" : "error";

  const copy = (
    <>
      <Toast.Title className="undo-text" title={notice.text} />
      {notice.items && (
        <Toast.Description render={<ul />} className="undo-items">
          {notice.items.map((item, index) => (
            <li key={index} title={item}>
              <span className="text-ellipsis">{item}</span>
            </li>
          ))}
          {notice.rest && (
            <li className="undo-rest">
              <span className="text-ellipsis">{notice.rest}</span>
            </li>
          )}
        </Toast.Description>
      )}
    </>
  );

  const actions = (
    <>
      {notice.offer && (
        <Toast.Action data-action={notice.offer} disabled={busy} onClick={step}>
          {notice.offer === "redo" ? "Redo" : "Undo"}
        </Toast.Action>
      )}
      <Toast.Close
        aria-label="Dismiss"
        className={buttonClass("ghost", { className: "toast-close" })}
      >
        <Icon name="close" size={8} />
      </Toast.Close>
    </>
  );

  return (
    <Toast.Viewport className="toast-viewport">
      {toasts.map((toast) => (
        <Toast.Root
          key={toast.id}
          toast={toast}
          className="toast-card undo-toast"
          data-failed={notice.failed || undefined}
          swipeDirection={[]}
        >
          <Notice
            tone={notice.failed ? failureTone : "plain"}
            icon={notice.failed ? undefined : "check-circle"}
            message={copy}
            inlineAction={actions}
          />
        </Toast.Root>
      ))}
    </Toast.Viewport>
  );
}
