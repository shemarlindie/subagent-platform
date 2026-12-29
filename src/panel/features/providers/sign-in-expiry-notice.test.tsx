// @vitest-environment jsdom
import { act, cleanup, fireEvent, render } from "@testing-library/react";
import { expect, test, vi } from "vitest";

import { ControllerContext } from "../../app/state/controller-context.tsx";
import {
  claudeWorker,
  setup,
} from "../../app/state/controller-test-harness.ts";
import { formatUserDate } from "../../shared/utils/user-date-time.ts";
import { SignInExpiryNotice } from "./sign-in-expiry-notice.tsx";

test("an idle panel updates the sign-in warning when it starts, returns and expires", (t) => {
  const day = 86_400_000;
  vi.useFakeTimers();

  t.onTestFinished(() => {
    cleanup();
    localStorage.clear();
    vi.useRealTimers();
  });

  const { controller } = setup();
  const worker = claudeWorker(true);

  const notice = (credential_expires_at?: string) => {
    const readiness = { ready: true, details: {}, credential_expires_at };

    return (
      <ControllerContext.Provider value={controller}>
        <SignInExpiryNotice worker={{ ...worker, readiness }} />
      </ControllerContext.Provider>
    );
  };

  const view = render(notice());
  expect(view.queryByRole("status")).toBeNull();
  view.rerender(notice("invalid"));
  expect(view.queryByRole("status")).toBeNull();

  const inDays = (days: number) =>
    new Date(Date.now() + days * day).toISOString();

  view.rerender(notice(inDays(11)));
  const endsAt = inDays(40);
  view.rerender(notice(endsAt));

  const advance = (ms: number) =>
    act(() => {
      vi.advanceTimersByTime(ms);
    });

  expect(view.queryByRole("status")).toBeNull();
  // Cross the old deadline and the browser's maximum timer delay.
  advance(30 * day - 1);
  expect(view.queryByRole("status")).toBeNull();
  advance(1);
  fireEvent.click(view.getByRole("button", { name: "Dismiss" }));
  expect(view.queryByRole("status")).toBeNull();
  advance(day);

  expect(view.getByRole("status").textContent).toContain(
    formatUserDate(endsAt, controller.getSnapshot().host),
  );

  advance(9 * day);
  expect(view.getByRole("status").textContent).toContain("may have ended");
});
