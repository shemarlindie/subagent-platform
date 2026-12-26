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

  async function save(servers: boolean | null) {
    if (disabled || !selected) return;
    setBusy(true);
    setError(undefined);

    try {
      const active = await controller.projects.saveApproval(
        selected,
        servers,
        turns,
      );

      setTurns(active);
      setEdited(undefined);

      reload(
        servers === null
          ? current.filter((row) => row !== selected)
          : current.map((row) =>
              row === selected ? { ...row, servers } : row,
            ),
      );
    } catch (failure) {
      setError(errorMessage(failure));
      reload();
    } finally {
      setBusy(false);
    }
  }

  async function stop(turn: ApprovalTurn) {
    setBusy(true);
    setError(undefined);

    try {
      await controller.projects.stopTurn(turn);
      setTurns(turns.filter((row) => row !== turn));
    } catch (failure) {
      setError(errorMessage(failure));
    } finally {
      setBusy(false);
    }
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
