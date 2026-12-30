import { useEffect, useReducer } from "react";

import { Button } from "../../shared/components/button/button.tsx";
import { Presence } from "../../shared/components/motion/presence.tsx";
import { Notice } from "../../shared/components/notice/notice.tsx";
import { useDocumentVisible } from "../../shared/utils/use-document-visible.ts";
import type { UserDateTimePreferences } from "../../shared/utils/user-date-time.ts";
import { signInWarning } from "./sign-in-expiry.ts";
import type { Worker } from "./types.ts";
import { useSignInExpiryDismissal } from "./use-sign-in-expiry-dismissal.ts";

interface SignInExpiryNoticeProps {
  worker: Worker;
  host: UserDateTimePreferences;
}

export function SignInExpiryNotice({ worker, host }: SignInExpiryNoticeProps) {
  const { hiddenUntil, dismiss } = useSignInExpiryDismissal(worker.provider);
  const { next, notice } = signInWarning(worker, hiddenUntil, host);
  const visible = useDocumentVisible();
  const [, redraw] = useReducer((value: number) => value + 1, 0);

  // Recheck after each wake, including sign-ins longer than the maximum timer delay.
  useEffect(() => {
    if (!visible || next === undefined) return;

    const timer = setTimeout(
      redraw,
      Math.min(next - Date.now(), 2_147_483_647),
    );

    return () => clearTimeout(timer);
  });

  return (
    <Presence show={Boolean(notice)}>
      {notice && (
        <div className="worker-readiness" role="status">
          <Notice
            tone="warning"
            icon="clock"
            message={
              <>
                {notice.message} <code>{notice.command}</code> in a terminal to
                sign in again.
              </>
            }
            inlineAction={
              <Button variant="text" onClick={dismiss}>
                Dismiss
              </Button>
            }
          />
        </div>
      )}
    </Presence>
  );
}
