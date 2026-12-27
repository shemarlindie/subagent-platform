import { useState } from "react";

import type { ApprovalTurn } from "../../../core/shared/projects/project-approval.ts";
import {
  useController,
  useSnapshot,
} from "../../app/state/controller-context.tsx";
import { errorMessage } from "../../shared/utils/error-message.ts";
import { useProjectRead } from "./use-project-read.ts";

export function useProjectApprovals(repository?: string) {
  const controller = useController();
  const revision = useSnapshot((state) => state.folderTrustRevision);

  const {
    value: current,
    lastValue: list,
    error: readError,
    reload,
  } = useProjectRead(revision, () => controller.projects.approvals());

  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string>();
  const [turns, setTurns] = useState<ApprovalTurn[]>([]);

  // Background reads may replace this checkout's approval while its editor is open.
  const [edited, setEdited] = useState<string>();
  const selected = list?.find((item) => item.repository === repository);
  const disabled = busy || !current;
  const changed = !!selected && !selected.paused && selected.version === edited;

  function toggle() {
    setError(undefined);
    setEdited(changed ? undefined : selected?.version);
  }

  async function run(write: () => Promise<void>) {
    setBusy(true);
    setError(undefined);

    try {
      await write();
    } catch (failure) {
      setError(errorMessage(failure));
      reload();
    } finally {
      setBusy(false);
    }
  }

  function save(servers: boolean | null) {
    if (disabled || !selected) return;

    void run(async () => {
      setTurns(
        await controller.projects.saveApproval(selected, servers, turns),
      );

      setEdited(undefined);

      reload(
        current.flatMap((row) => {
          if (row !== selected) return row;

          return servers === null ? [] : { ...row, servers };
        }),
      );
    });
  }

  function stop(turn: ApprovalTurn) {
    void run(async () => {
      await controller.projects.stopTurn(turn);
      setTurns(turns.filter((row) => row !== turn));
    });
  }

  return {
    list,
    selected,
    disabled,
    busy,
    changed,
    toggle,
    save,
    feedback: { error, readError, reload: () => reload(), turns, busy, stop },
    loading: !current && !readError,
  };
}
