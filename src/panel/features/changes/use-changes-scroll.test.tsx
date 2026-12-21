// @vitest-environment jsdom
import assert from "node:assert/strict";

import { cleanup, fireEvent, render } from "@testing-library/react";
import { onTestFinished, test, vi } from "vitest";

import type { ChangesReading } from "./changes-reading.ts";
import { useChangesScroll } from "./use-changes-scroll.ts";

type HarnessProps = { reading: ChangesReading };

function Harness({ reading }: HarnessProps) {
  const { viewportRef } = useChangesScroll(reading, true);

  return (
    <div data-testid="scroller" style={{ overflowY: "auto" }}>
      <div ref={viewportRef}>
        <details data-changed-file="a.ts" />
      </div>
    </div>
  );
}

test("the saved place is restored, and the restore's own scroll doesn't replace it", () => {
  onTestFinished(cleanup);
  vi.spyOn(HTMLElement.prototype, "scrollHeight", "get").mockReturnValue(1000);
  vi.spyOn(HTMLElement.prototype, "clientHeight", "get").mockReturnValue(200);

  const position = { top: 120, anchor: { path: "gone.ts", top: 5 } };
  const reading: ChangesReading = { position, open: new Map() };
  const view = render(<Harness reading={reading} />);
  const scroller = view.getByTestId("scroller");

  assert.equal(scroller.scrollTop, 120);

  fireEvent.scroll(scroller);
  assert.equal(reading.position, position);

  // The reader's scroll is saved.
  scroller.scrollTop = 40;
  fireEvent.scroll(scroller);
  assert.equal(reading.position?.top, 40);

  // Returning to the restored offset is the reader's too.
  scroller.scrollTop = 120;
  fireEvent.scroll(scroller);
  assert.equal(reading.position?.top, 120);
});
