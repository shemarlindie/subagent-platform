import { cleanup, render } from "@testing-library/react";
import { useRef } from "react";
import { afterEach, expect, test, vi } from "vitest";

import { captureAnimations } from "../../../shared/utils/dom-test-harness.ts";
import { useNewTaskMotion } from "./use-new-task-motion.ts";

afterEach(cleanup);

type ViewProps = { composing: boolean; taskId?: string };

function View({ composing, taskId = "one" }: ViewProps) {
  const detail = useRef<HTMLElement>(null);
  const taskViewRef = useNewTaskMotion(detail, composing, taskId);

  return (
    <section ref={detail}>
      {composing ? (
        <div className="new-task-view">
          <div className="evidence" />
          <div className="chat-composer-box new-task-box" />
        </div>
      ) : (
        <div key={taskId} ref={taskViewRef}>
          <div className="task-header">
            <button id="title">Task title</button>
          </div>
          <div className="evidence">
            <div className="tabs" id="tabs">
              Chat
            </div>
          </div>
          <div className="chat-composer-box" />
        </div>
      )}
    </section>
  );
}

function motion(reduced = false) {
  const { calls, media } = captureAnimations();
  media.matches = reduced;

  vi.spyOn(HTMLElement.prototype, "getBoundingClientRect").mockImplementation(
    function (this: HTMLElement) {
      const height = this.classList.contains("new-task-box") ? 168.5 : 64.25;

      return new DOMRect(0, 0, 400, height);
    },
  );

  return calls;
}

test("opening new task reverses header, tabs and composer motion and removes visual copies", () => {
  const calls = motion();
  const view = render(<View composing={false} />);
  view.rerender(<View composing />);
  expect(calls).toHaveLength(3);

  const copies =
    view.container.querySelectorAll<HTMLElement>("[aria-hidden=true]");

  expect(copies).toHaveLength(2);

  for (const copy of copies) {
    expect(copy.inert).toBe(true);
    expect(copy.querySelector("[id]")).toBeNull();
    expect(copy.id).toBe("");
  }

  view.rerender(<View composing />);
  expect(calls).toHaveLength(3);
  calls.forEach(({ animation }) => animation.onfinish?.());
  expect(view.container.querySelector("[aria-hidden=true]")).toBeNull();
});

test("leaving new task cancels motion and removes copies before another task opens", () => {
  const calls = motion();
  const view = render(<View composing={false} />);
  view.rerender(<View composing />);
  expect(calls).toHaveLength(3);
  view.rerender(<View composing={false} taskId="two" />);
  expect(view.container.querySelector("[aria-hidden=true]")).toBeNull();

  calls.forEach(({ animation }) =>
    expect(animation.cancel).toHaveBeenCalledOnce(),
  );
});

test("reduced motion skips the transition when reopening the draft", () => {
  const calls = motion(true);
  const view = render(<View composing />);
  view.rerender(<View composing={false} />);
  view.rerender(<View composing />);
  expect(calls).toHaveLength(0);
  expect(view.container.querySelector("[aria-hidden=true]")).toBeNull();
});

test("an initial draft does not animate when animation support is available", () => {
  const calls = motion();
  render(<View composing />);
  expect(calls).toHaveLength(0);
});
