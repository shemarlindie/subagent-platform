import { Fragment, memo, type Ref } from "react";

import { STANDARD_SPEED } from "../../../../../core/shared/providers/speed.ts";
import { titleCase, withFinalPeriod } from "../../../../../core/shared/text.ts";
import { useSnapshot } from "../../../../app/state/controller-context.tsx";
import type { Task } from "../../../../app/state/types.ts";
import { Icon } from "../../../../shared/components/icons/icons.tsx";
import { Presence } from "../../../../shared/components/motion/presence.tsx";
import { SpeedMark } from "../../../speed/speed-mark.tsx";
import { taskSpeed } from "../../../speed/task-speed.ts";
import { taskWorkerIconName } from "../../list/worker-profile-icons.ts";
import { ContextUsageMeter } from "./context-usage-meter.tsx";
import { PromptCacheTimer } from "./prompt-cache-timer.tsx";
import { runSettings } from "./run-settings.ts";
import { TaskSettingsPopover } from "./task-settings-popover.tsx";

type TaskRunSettingsProps = { task: Task; ref?: Ref<HTMLUListElement> };

/** Show the task settings beside the composer and explain overrides in the popover. */
export const TaskRunSettings = memo(function TaskRunSettings({
  task,
  ref,
}: TaskRunSettingsProps) {
  const workers = useSnapshot((state) => state.workers);

  const chat = useSnapshot((state) =>
    state.chat?.task === task.id ? state.chat : undefined,
  );

  const profile = titleCase(task.worker_profile);
  const settings = runSettings(task, workers, chat);
  const speed = taskSpeed(task, chat);

  const rows = [{ name: "Worker profile", label: profile }, ...settings];

  const overrides = settings.flatMap(({ name, requested, reason }) =>
    requested ? [{ name, label: requested, reason }] : [],
  );

  const overrideIntro =
    overrides.length === 1
      ? "The task couldn’t use this requested setting."
      : "The task couldn’t use these requested settings.";

  const description = [
    ...rows.map(({ name, label }) => `${name}: ${label}`),
    ...(overrides.length ? [overrideIntro] : []),
    ...overrides.flatMap(({ name, label, reason }) =>
      reason ? [`${name}: ${label}`, reason] : [`${name}: ${label}`],
    ),
    ...(speed.mark.id === STANDARD_SPEED ? [] : [`Speed: ${speed.status}`]),
  ]
    .map(withFinalPeriod)
    .join(" ");

  return (
    <ul ref={ref} className="task-run-settings" aria-label="Task settings">
      <PromptCacheTimer task={task} />
      <ContextUsageMeter task={task} />
      <li className="task-run-summary-item">
        <TaskSettingsPopover
          task={task}
          speed={speed}
          label={description}
          facts={
            <span className="run-setting-tooltip-rows task-run-tooltip">
              {rows.map(({ name, label }) => (
                <span key={name}>
                  <span>{name}</span>
                  <span>{label}</span>
                </span>
              ))}
              {overrides.length > 0 && (
                <span className="task-run-override-intro">{overrideIntro}</span>
              )}
              {overrides.map(({ name, label, reason }) => (
                <Fragment key={name}>
                  <span>
                    <span>{name}</span>
                    <span>{label}</span>
                  </span>
                  {reason && <small>{reason}</small>}
                </Fragment>
              ))}
            </span>
          }
        >
          <span className="task-run-profile">
            <Icon name={taskWorkerIconName(task.worker_profile)} size={10} />
            <span className="visually-hidden">{profile}</span>
          </span>
          <Presence
            show={speed.mark.id !== STANDARD_SPEED}
            as="span"
            variant="fold"
          >
            <SpeedMark speed={speed.mark} />
          </Presence>
          {settings.map(({ name, label, compact }) => (
            <span
              key={name}
              className="task-run-setting"
              data-compact={compact ? undefined : "hidden"}
            >
              {compact === label ? (
                label
              ) : (
                <>
                  <span className="visually-hidden">{label}</span>
                  {compact && (
                    <span
                      className="task-run-setting-compact"
                      aria-hidden="true"
                    >
                      {compact}
                    </span>
                  )}
                </>
              )}
            </span>
          ))}
        </TaskSettingsPopover>
      </li>
    </ul>
  );
});
