import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, expect, test, vi } from "vitest";

import { SegmentedOption } from "./segmented-option.tsx";
import { TooltipWrapper } from "./tooltip.tsx";

afterEach(cleanup);

test("scrolling closes an open tooltip at once, even inside a nested container", async () => {
  const view = render(
    <div data-testid="scroller">
      <TooltipWrapper label="Copy path">
        <button type="button">Copy</button>
      </TooltipWrapper>
    </div>,
  );

  await userEvent.setup().hover(view.getByRole("button"));
  await screen.findByRole("tooltip");

  // Scroll events do not bubble, so this checks the capture listener on the document.
  fireEvent.scroll(view.getByTestId("scroller"));

  expect(screen.queryByRole("tooltip")).toBeNull();
});

test("scrolling a tooltip's own text keeps it open", async () => {
  const view = render(
    <TooltipWrapper label="Long message">
      <button type="button">Message</button>
    </TooltipWrapper>,
  );

  await userEvent.setup().hover(view.getByRole("button"));
  const tooltip = await screen.findByRole("tooltip");

  fireEvent.scroll(tooltip);

  screen.getByRole("tooltip");
});

test("a disabled segmented option can't be picked but still shows why", async () => {
  const onPressedChange = vi.fn();

  const view = render(
    <SegmentedOption
      disabled
      tooltip="Fast is off"
      onPressedChange={onPressedChange}
    >
      Fast
    </SegmentedOption>,
  );

  const user = userEvent.setup();
  await user.hover(view.getByRole("button"));
  expect((await screen.findByRole("tooltip")).textContent).toBe("Fast is off");

  await user.click(view.getByRole("button"));
  expect(onPressedChange).not.toHaveBeenCalled();
});
