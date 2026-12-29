import { useEffect } from "react";

import type { ProviderCommand } from "../../../../../core/shared/providers/types.ts";
import { taskFolder } from "../../../../../core/shared/tasks/model.ts";
import {
  useController,
  useSnapshot,
} from "../../../../app/state/controller-context.tsx";
import { useSessionState } from "../../../../app/state/session/use-session-state.ts";
import type { Task } from "../../../../app/state/types.ts";
import { projectRemoved } from "../../../projects/selectors.ts";
import { commandToken } from "./command-match.ts";

// Match the reuse window for provider command discovery.
const COMMAND_REUSE_MS = 5 * 60_000;

/** Refresh expired suggestions on slash edits. Keep the last list while waiting or after a failure. */
export function useTaskCommands(
  task: Task | undefined,
  sessionId: string,
  draft: string,
) {
  const controller = useController();

  const { revision, removed } = useSnapshot((state) => ({
    revision: state.folderTrustRevision,
    removed: projectRemoved(state, task),
  }));

  const [read, update] = useSessionState(
    "task",
    sessionId,
    (state) => state.commandRead,
  );

  const key =
    task && !task.project_review && !removed
      ? JSON.stringify([
          task.id,
          task.provider,
          task.repository,
          taskFolder(task),
          task.project_scope,
          task.provider_options,
          revision,
        ])
      : undefined;

  const token = commandToken(draft);

  useEffect(() => {
    const current = () => controller.session.get("task", sessionId).commandRead;
    const cached = current();
    const last = cached?.key === key ? cached : undefined;

    if (!key || !token) {
      if (cached && !last) update({ commandRead: undefined });

      return;
    }

    if (last?.pending || (last?.expires && Date.now() < last.expires)) return;

    const pending = {
      key,
      commands: last?.commands ?? [],
      pending: true as const,
    };

    update({ commandRead: pending });

    controller
      .tool<{ commands: ProviderCommand[] }>("app_list_commands", {
        task_id: sessionId,
      })
      .then(
        ({ commands }) => {
          if (current() === pending) {
            update({
              commandRead: {
                key,
                commands,
                expires: Date.now() + COMMAND_REUSE_MS,
              },
            });
          }
        },
        () => {
          // A failed refresh keeps the last list eligible for the next interaction.
          if (current() === pending) update({ commandRead: last });
        },
      );
  }, [controller, key, sessionId, token, update]);

  return read && read.key === key ? read.commands : [];
}
