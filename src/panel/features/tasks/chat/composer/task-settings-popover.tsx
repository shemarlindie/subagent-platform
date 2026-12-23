import { Popover } from "@base-ui/react/popover";
import { useRef, type ReactNode } from "react";

import { useController } from "../../../../app/state/controller-context.tsx";
import type { Task } from "../../../../app/state/types.ts";
import { SpeedRow } from "../../../speed/speed-row.tsx";
import { taskSpeedNote, type TaskSpeed } from "../../../speed/task-speed.ts";

type TaskSettingsPopoverProps = {
  task: Task;
  speed: TaskSpeed;
  /** The settings in full, which name the button. */
  label: string;
  facts: ReactNode;
  children: ReactNode;
};

/**
 * The composer's settings summary as a button. Hovering or clicking opens the
 * settings in full, with the speed to use from the next turn when the model
 * offers more than Standard.
 */
export function TaskSettingsPopover({
  task,
  speed,
  label,
  facts,
  children,
}: TaskSettingsPopoverProps) {
  const controller = useController();
  const popup = useRef<HTMLDivElement>(null);

  return (
    <Popover.Root>
      <Popover.Trigger
        openOnHover
        delay={250}
        className="task-run-summary run-setting-trigger"
        aria-label={label}
      >
        {children}
      </Popover.Trigger>
      <Popover.Portal>
        <Popover.Positioner
          className="menu-positioner"
          side="top"
          align="end"
          sideOffset={6}
          collisionPadding={8}
        >
          <Popover.Popup
            ref={popup}
            className="task-settings-popup"
            aria-label="Task settings"
            initialFocus={() =>
              popup.current?.querySelector<HTMLElement>(
                '[aria-pressed="true"]',
              ) ?? true
            }
          >
            {facts}
            {speed.choices.length > 0 && (
              <SpeedRow
                choices={speed.choices}
                value={speed.id}
                status={speed.status}
                paused={speed.paused}
                describe={(choice) => taskSpeedNote(speed, choice)}
                onValueChange={(next) =>
                  controller.run(() =>
                    controller.taskActions.setSpeed(task, next),
                  )
                }
              />
            )}
          </Popover.Popup>
        </Popover.Positioner>
      </Popover.Portal>
    </Popover.Root>
  );
}
