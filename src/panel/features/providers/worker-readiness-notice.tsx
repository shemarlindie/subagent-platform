import { useSnapshot } from "../../app/state/controller-context.tsx";
import { Notice } from "../../shared/components/notice/notice.tsx";
import { providerName } from "./provider-name.ts";
import { ReadinessMessage } from "./readiness-message.tsx";
import { SignInExpiryNotice } from "./sign-in-expiry-notice.tsx";

/**
 * Says which workers can't start tasks and how to fix it, such as a missing
 * Claude Code CLI, and warns when a worker's sign-in ends soon.
 */
export function WorkerReadinessNotice() {
  const { workers, host } = useSnapshot(["workers", "host"]);

  const unready = workers.flatMap(({ provider, readiness }) =>
    readiness?.ready === false ? [{ provider, readiness }] : [],
  );

  return (
    <>
      {unready.length > 0 && (
        <div className="worker-readiness" role="alert">
          {unready.map(({ provider, readiness }) => (
            <Notice
              key={provider}
              tone="error"
              heading={`${providerName(provider, workers)} can't start tasks`}
              message={<ReadinessMessage readiness={readiness} />}
            />
          ))}
        </div>
      )}
      {workers.map((worker) => (
        <SignInExpiryNotice key={worker.provider} worker={worker} host={host} />
      ))}
    </>
  );
}
