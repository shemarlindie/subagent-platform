// @vitest-environment jsdom
import { act, cleanup, fireEvent, render } from "@testing-library/react";
import { expect, test, vi } from "vitest";

import { SignInExpiryNotice } from "./sign-in-expiry-notice.tsx";

test("an idle panel updates the sign-in warning when it starts, returns and expires", (t) => {
  const day = 86_400_000;
  vi.useFakeTimers();
  vi.setSystemTime(Date.UTC(2026, 0, 1));

  t.onTestFinished(() => {
    cleanup();
    localStorage.clear();
    vi.useRealTimers();
  });

  const host = { locale: "en-US", timeZone: "UTC" };

  const notice = (credential_expires_at?: string) => {
    const worker = {
      provider: "claude",
      profiles: [],
      capabilities: {},
      readiness: { ready: true, details: {}, credential_expires_at },
    };

    return <SignInExpiryNotice worker={worker} host={host} />;
  };

  const view = render(notice());
  expect(view.queryByRole("status")).toBeNull();
  view.rerender(notice("invalid"));
  expect(view.queryByRole("status")).toBeNull();

  view.rerender(notice("2026-01-12T00:00:00Z"));
  view.rerender(notice("2026-02-10T00:00:00Z"));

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

  expect(view.getByRole("status").textContent).toContain("Feb 10, 2026");

  advance(9 * day);
  expect(view.getByRole("status").textContent).toContain("may have ended");
});
