import { memo, useState } from "react";

import {
  useController,
  useSnapshot,
} from "../../../../app/state/controller-context.tsx";
import { findTask } from "../../../../app/state/selectors.ts";
import type { Task } from "../../../../app/state/types.ts";
import { Button } from "../../../../shared/components/button/button.tsx";
import { useAutoList } from "../../../../shared/components/motion/auto-list.ts";
import { Presence } from "../../../../shared/components/motion/presence.tsx";
import { projectRemoved } from "../../../projects/selectors.ts";
import { useRowReorder } from "../../shared/use-row-reorder.ts";
import { QueueMessageText } from "./queue-message-text.tsx";
import { QueuedMessageRow, type QueueAction } from "./queued-message-row.tsx";
import { UncertainMessageRow } from "./uncertain-message-row.tsx";
import { useQueueScroll } from "./use-queue-scroll.ts";

type MessageQueueProps = {
  taskId: string;
  pending: Task["pending_steers"];
  queue: Task["queue"];
  paused: boolean;
  retry?: boolean;
  /** Whether the task is running a turn that queued messages can steer. */
  steerable: boolean;
};

/**
 * Messages not sent yet, above the composer: steers the running turn takes
 * after its next tool call, then queued messages that each start a turn.
 * Queued messages can be reordered by dragging or with Alt+Up/Down.
 * Memoized and given only the queue, so the task's other changes, such as its
 * runtime, render nothing here.
 */
export const MessageQueue = memo(function MessageQueue({
  taskId,
  pending,
  queue,
  paused,
  retry,
  steerable,
}: MessageQueueProps) {
  const controller = useController();
  const busy = useSnapshot((state) => state.busy);

  const removed = useSnapshot((state) =>
    projectRemoved(state, findTask(state, taskId)),
  );

  const [error, setError] = useState<string>();
  // Steers the worker already has lead the queue and stay there.
  const first = queue.filter((message) => message.recorded).length;
  const uncertain = queue.find((message) => message.submission === "uncertain");
  const reorderable = queue.length - first > 1;
  // Rows fade in when added, out when sent or removed, and slide when reordered.
  const [pendingList] = useAutoList<HTMLUListElement>();
  const { ref: queueList, arrival } = useQueueScroll(queue);

  /** Runs `action` on the task as it is now, and resolves whether it worked. */
  const act = async (action: QueueAction) => {
    const state = controller.getSnapshot();
    const task = findTask(state, taskId);
    if (state.busy || !task) return false;
    const error = await action(task);

    setError(error);

    return !error;
  };

  const reorder = useRowReorder(
    queue,
    (message, index) =>
      act((task) => controller.taskActions.moveQueued(task, message.id, index)),
    first,
  );

  const interrupt = () =>
    act((task) => controller.taskActions.interruptTask(task, true));

  const resume = () => act((task) => controller.taskActions.resumeQueue(task));
  const clear = () => act((task) => controller.taskActions.clearQueue(task));

  const resolveDelivery = (messageId: string, resend: boolean) =>
    controller.run(() =>
      act((task) =>
        controller.taskActions.resolveDelivery(task, messageId, resend),
      ),
    );

  return (
    <Presence show={pending.length > 0 || queue.length > 0 || Boolean(retry)}>
      <section className="chat-queue" aria-label="Messages not sent yet">
        {retry && !uncertain && (
          <Button
            variant="text"
            underline
            disabled={busy || removed}
            onClick={() => controller.run(resume)}
          >
            Retry turn
          </Button>
        )}
        <Presence show={pending.length > 0}>
          <div className="chat-queue-group" data-group="steers">
            <div className="chat-queue-header">
              <span>Steer</span>
              <Button
                variant="text"
                underline
                disabled={busy}
                onClick={() => controller.run(interrupt)}
              >
                Interrupt and send now
              </Button>
            </div>
            <ul ref={pendingList}>
              {pending.map((item) => (
                <li key={item.id}>
                  <div className="chat-queue-item" data-message={item.id}>
                    <QueueMessageText message={item.message} />
                  </div>
                </li>
              ))}
            </ul>
          </div>
        </Presence>
        <Presence show={queue.length > 0}>
          <div
            className="chat-queue-group"
            data-group="queue"
            data-paused={paused || undefined}
          >
            <div className="chat-queue-header">
              <span>
                {paused ? "Queue paused" : "Queued"} · {queue.length}
              </span>
              {paused && !uncertain && !retry && (
                <span className="chat-queue-controls">
                  <Button
                    variant="text"
                    underline
                    disabled={busy || removed}
                    onClick={() => controller.run(resume)}
                  >
                    Resume
                  </Button>
                  <Button
                    variant="text"
                    underline
                    disabled={busy}
                    onClick={() => controller.run(clear)}
                  >
                    Clear
                  </Button>
                </span>
              )}
            </div>
            <div className="chat-queue-scroll">
              <ul className="scroll-fade" ref={queueList} {...reorder.group}>
                {queue.map((message, index) => {
                  const key = message.id;

                  return (
                    <li key={key}>
                      {message.submission === "uncertain" ? (
                        <UncertainMessageRow
                          text={message.message}
                          busy={busy}
                          resolve={
                            message.id === uncertain?.id
                              ? (resend) => resolveDelivery(key, resend)
                              : undefined
                          }
                        />
                      ) : (
                        <QueuedMessageRow
                          message={message}
                          front={index === 0}
                          busy={busy}
                          steerable={steerable && !uncertain}
                          act={act}
                          reorder={
                            reorderable
                              ? reorder.row(message, index, message.message)
                              : undefined
                          }
                        />
                      )}
                    </li>
                  );
                })}
              </ul>
              {/* Keyed so each message queued out of view replays it. */}
              {arrival && (
                <span className="chat-queue-arrival" key={arrival.id} />
              )}
              <span
                className="visually-hidden"
                role="status"
                aria-live="polite"
                aria-atomic="true"
              >
                {arrival &&
                  `New message queued below. ${arrival.queued} queued.`}
              </span>
            </div>
          </div>
        </Presence>
        {error && (
          <p className="chat-error error" role="alert">
            {error}
          </p>
        )}
      </section>
    </Presence>
  );
});
