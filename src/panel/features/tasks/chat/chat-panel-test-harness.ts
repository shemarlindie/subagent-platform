import { Tooltip } from "@base-ui/react/tooltip";
import { act, cleanup, fireEvent, render } from "@testing-library/react";
import { createElement } from "react";
import { onTestFinished, vi } from "vitest";

import type { ChatItem } from "../../../../core/shared/tasks/conversation/chat.ts";
import type { ReadChange } from "../../../../core/shared/tasks/conversation/unread.ts";
import { ControllerContext } from "../../../app/state/controller-context.tsx";
import {
  setup as setupController,
  task as taskFixture,
} from "../../../app/state/controller-test-harness.ts";
import type { Event, Task } from "../../../app/state/types.ts";
import { ChatPanel } from "./chat-panel.tsx";
import type { ChatState } from "./chat-state.ts";

const base: Task = {
  ...taskFixture("task-1", "/repo"),
  worker_profile: "implementer",
  title: "Implement",
  description: "Implement the change",
  budget: { max_cost_usd: 5 },
  status: "completed",
  runtime_ms: 60000,
  cost_usd: 1,
};

function setup(
  patch: Partial<Task> = {},
  events: Event[] = [],
  chatItems: ChatItem[] = [],
  chat: Partial<ChatState> = {},
) {
  onTestFinished(cleanup);
  const task = { ...base, ...patch };

  const { controller } = setupController();

  const tool = vi
    .spyOn(controller, "tool")
    .mockImplementation(async (name, args = {}) =>
      name === "set_tasks_read"
        ? {
            tasks: (args.changes as ReadChange[]).map(
              ({ task_id, read, event_id = 1 }) => ({
                task_id,
                unread: !read,
                through: read ? event_id : event_id - 1,
              }),
            ),
            skipped: [],
          }
        : {},
    );

  vi.spyOn(controller, "refresh").mockResolvedValue();
  void controller.selection.select(task.id);

  // The open task is listed, as the inspector opens it from the task list.
  const snapshot = {
    ...controller.getSnapshot(),
    tasks: [task],
    events,
    chat: {
      task: task.id,
      items: chatItems,
      cursor: chatItems.length,
      ...chat,
    },
  };

  const getSnapshot = controller.getSnapshot.bind(controller);
  let snapshotBusy = snapshot.busy;
  let snapshotMark = snapshot.newMark;
  let visibleSnapshot = snapshot;

  vi.spyOn(controller, "getSnapshot").mockImplementation(() => {
    const { busy, newMark } = getSnapshot();

    // Actions that change these show here; the rest of the snapshot stays fixed.
    if (busy !== snapshotBusy || newMark !== snapshotMark) {
      snapshotBusy = busy;
      snapshotMark = newMark;
      visibleSnapshot = { ...snapshot, busy, newMark };
    }

    return visibleSnapshot;
  });

  // The snapshot changes below bypass `patch`, so they notify subscribers here.
  const listeners = new Set<() => void>();
  const subscribe = controller.subscribe;

  vi.spyOn(controller, "subscribe").mockImplementation((listener) => {
    listeners.add(listener);
    const unsubscribe = subscribe(listener);

    return () => {
      listeners.delete(listener);

      return unsubscribe();
    };
  });

  const notify = () => act(() => listeners.forEach((listener) => listener()));

  // Chat remounts for each opening, as the inspector keys it by task.
  let opening = 0;

  const panel = (current: Task) =>
    createElement(
      ControllerContext.Provider,
      { value: controller },
      createElement(
        Tooltip.Provider,
        null,
        createElement(ChatPanel, {
          key: opening,
          task: current,
          taskId: current.id,
        }),
      ),
    );

  const view = render(panel(task));

  const updateTask = (patch: Partial<Task>) => {
    const current = { ...task, ...patch };
    snapshot.tasks = [current];
    visibleSnapshot = { ...snapshot };
    view.rerender(panel(current));
    notify();
  };

  const updateChat = (items: ChatItem[]) => {
    snapshot.chat = { task: task.id, items, cursor: items.length };
    visibleSnapshot = { ...snapshot };
    notify();
  };

  const reopen = (patch: Partial<Task>) => {
    opening++;
    updateTask(patch);
  };

  const getComposer = () =>
    view.getByRole("textbox", { name: "Message" }) as HTMLTextAreaElement;

  const type = (text: string) =>
    fireEvent.change(getComposer(), { target: { value: text } });

  return {
    controller,
    task,
    tool,
    view,
    reopen,
    get composer() {
      return getComposer();
    },
    type,
    updateTask,
    updateChat,
  };
}

const sent = (tool: ReturnType<typeof setup>["tool"]) =>
  tool.mock.calls.map(([name, args]) => [name, args]);

export { sent, setup };

const noteItems: ChatItem[] = Array.from({ length: 6 }, (_, index) => ({
  kind: "note",
  id: `note-${index}`,
  event_id: index,
  timestamp: "",
  note: "compaction",
  text: `Note ${index}`,
}));

/** A Chat history 600 px tall in a 200 px viewport, scrolled into its history. */
function scrollIntoHistory(view: ReturnType<typeof setup>["view"]) {
  const history = view.getByRole("region", { name: "Chat history" });
  let scrollTop = 400;

  Object.defineProperties(history, {
    clientHeight: { configurable: true, value: 200 },
    scrollHeight: { configurable: true, value: 600 },
    scrollTop: {
      configurable: true,
      get: () => scrollTop,
      set: (value: number) => {
        scrollTop = value;
      },
    },
  });

  history.scrollTop = 100;
  fireEvent.scroll(history);
}

export { noteItems, scrollIntoHistory };

/** A worker message and the completed outcome displayed with it. */
export function replyItems(turn: number): ChatItem[] {
  const id = `response-${turn}`;
  const eventId = 2 * turn - 1;

  return [
    {
      kind: "message",
      id,
      event_id: eventId,
      message: {
        id,
        event_id: eventId,
        timestamp: "2026-10-09T12:00:00Z",
        turn,
        from: "worker",
        kind: "message",
        text: "Response text",
      },
    },
    {
      kind: "outcome",
      id: `outcome-${turn}`,
      event_id: eventId + 1,
      timestamp: "2026-10-09T12:00:01Z",
      turn,
      outcome: "completed",
      runtime_ms: 1000,
      cost_usd: 0,
    },
  ];
}
