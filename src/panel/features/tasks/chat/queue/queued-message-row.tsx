import { useRef, useState, type KeyboardEvent } from "react";

import type { QueuedMessage } from "../../../../../core/shared/tasks/model.ts";
import { useController } from "../../../../app/state/controller-context.tsx";
import type { Task } from "../../../../app/state/types.ts";
import { IconButton } from "../../../../shared/components/button/icon-button.tsx";
import { Icon } from "../../../../shared/components/icons/icons.tsx";
import { Presence } from "../../../../shared/components/motion/presence.tsx";
import { useAnimatedHeight } from "../../../../shared/components/motion/use-animated-height.ts";
import type { RowReorder } from "../../shared/use-row-reorder.ts";
import { QueueMessageText } from "./queue-message-text.tsx";

/** A change to the queue, which resolves an error message when it fails. */
export type QueueAction = (task: Task) => Promise<string | undefined>;

type QueuedMessageRowProps = {
  message: QueuedMessage;
  busy: boolean;
  /** Whether the message is at the front of the queue. */
  front: boolean;
  /** Whether the task is running a turn that the message can steer. */
  steerable: boolean;
  /** Runs a change on the task and shows its error. Resolves whether it worked. */
  act: (action: QueueAction) => Promise<boolean>;
  reorder?: RowReorder;
};

/**
 * A message waiting for its turn, which can be steered, edited, moved or removed.
 */
export function QueuedMessageRow({
  message,
  busy,
  front,
  steerable,
  act,
  reorder,
}: QueuedMessageRowProps) {
  const controller = useController();
  const [draft, setDraft] = useState<string>();
  /** The text being edited, which a save replaces only if it's still current. */
  const [base, setBase] = useState("");
  // Only a switch between reading and editing fades, not the first render.
  const [switched, setSwitched] = useState(false);
  const row = useRef<HTMLDivElement>(null);
  const editing = draft !== undefined;
  const canMove = reorder?.container.draggable && !editing;
  const swap = switched ? " motion-swap" : "";
  useAnimatedHeight(row, editing);

  const edit = () => {
    setSwitched(true);
    setBase(message.message);
    setDraft(message.message);
  };

  const cancel = () => setDraft(undefined);

  const save = async () => {
    const text = draft?.trim();
    if (draft === base || text === base) return cancel();
    if (!text) return;

    const saved = await act((task) =>
      controller.taskActions.editQueued(task, message.id, base, text),
    );

    if (!saved) return;
    setBase(text);
    setDraft((current) => (current === draft ? undefined : current));
  };

  const remove = () =>
    act((task) => controller.taskActions.removeQueued(task, message.id));

  const steer = () =>
    act((task) => controller.taskActions.steerQueued(task, message.id));

  const handleEditKeyDown = (event: KeyboardEvent<HTMLTextAreaElement>) => {
    if (event.nativeEvent.isComposing) return;

    if (event.key === "Escape") {
      event.preventDefault();
      cancel();
    } else if (event.key === "Enter" && !event.shiftKey) {
      event.preventDefault();
      controller.run(save);
    }
  };

  return (
    <div
      ref={row}
      className="chat-queue-item"
      data-message={message.id}
      {...reorder?.container}
      draggable={Boolean(canMove) && !busy}
      // Stays focusable while busy, so a move in flight keeps focus.
      tabIndex={canMove ? 0 : undefined}
      aria-keyshortcuts={canMove ? "Alt+ArrowUp Alt+ArrowDown" : undefined}
      onKeyDown={canMove ? reorder.onKeyDown : undefined}
    >
      {/* The slot folds with reordering, and the handle pops with movability. */}
      <Presence show={Boolean(reorder)} as="span" variant="fold">
        <span className="chat-queue-grip">
          <Presence show={Boolean(canMove)} as="span" variant="pop">
            <Icon name="grip-vertical-double" size={10} />
          </Presence>
        </span>
      </Presence>
      {!editing ? (
        <QueueMessageText
          message={message}
          front={front}
          className={switched ? "motion-swap" : undefined}
        />
      ) : (
        <textarea
          className={`chat-queue-edit${swap}`}
          aria-label="Queued message"
          value={draft}
          maxLength={20000}
          autoFocus
          onChange={(event) => setDraft(event.target.value)}
          onKeyDown={handleEditKeyDown}
        />
      )}
      {/* Keyed so the other action set fades in after a switch. */}
      <div key={String(editing)} className={`chat-queue-actions${swap}`}>
        {!editing ? (
          <>
            {!message.recorded && steerable && (
              <IconButton
                label="Steer"
                icon="enter"
                size={10}
                className="chat-queue-icon-button"
                disabled={busy}
                onClick={() => controller.run(steer)}
              />
            )}
            {/* A steer the worker already has keeps its text. */}
            {!message.recorded && (
              <IconButton
                label="Edit"
                icon="pencil-simple"
                size={10}
                className="chat-queue-icon-button"
                disabled={busy}
                onClick={edit}
              />
            )}
            <IconButton
              label="Remove"
              icon="close"
              size={10}
              className="chat-queue-icon-button"
              disabled={busy}
              onClick={() => controller.run(remove)}
            />
          </>
        ) : (
          <>
            <IconButton
              label="Save"
              icon="check"
              size={10}
              className="chat-queue-icon-button"
              disabled={busy}
              onClick={() => controller.run(save)}
            />
            <IconButton
              label="Cancel"
              icon="minus"
              size={10}
              className="chat-queue-icon-button"
              onClick={cancel}
            />
          </>
        )}
      </div>
    </div>
  );
}
