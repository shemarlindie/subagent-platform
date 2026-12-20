import { providerMetadata } from "../../../core/shared/providers/metadata.ts";
import { useSnapshot } from "../../app/state/controller-context.tsx";
import { Notice } from "../../shared/components/notice/notice.tsx";
import { readinessMessage } from "./readiness-message.ts";
import { SignInExpiryNotice } from "./sign-in-expiry-notice.tsx";

/**
 * Says which workers can't start tasks and how to fix it, such as a missing
 * Claude Code CLI, and warns when a worker's sign-in ends soon.
 */
export function WorkerReadinessNotice() {
  const workers = useSnapshot((state) => state.workers);

  const unready = workers.filter((worker) => worker.readiness?.ready === false);

  return (
    <>
      {unready.length > 0 && (
        <div className="worker-readiness" role="alert">
          {unready.map((worker) => (
            <Notice
              key={worker.provider}
              tone="error"
              heading={
                <>
                  {providerMetadata(worker.provider, worker.metadata)
                    ?.displayName ?? worker.provider}{" "}
                  can't start tasks
                </>
              }
              message={readinessMessage(worker, (text, index) => (
                <code key={index}>{text}</code>
              ))}
            />
          ))}
        </div>
      )}
      {workers.map((worker) => (
        <SignInExpiryNotice key={worker.provider} worker={worker} />
      ))}
    </>
  );
}
