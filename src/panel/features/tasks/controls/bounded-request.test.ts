import { expect, onTestFinished, test, vi } from "vitest";

import { boundedRequest } from "./bounded-request.ts";

test("a failing observer keeps the call's own response and error", async () => {
  vi.useFakeTimers();

  onTestFinished(() => {
    vi.useRealTimers();
  });

  const response = { accepted: true };
  const failure = new Error("Rejected");

  const settled = vi.fn(() => {
    throw new Error("Observer failed");
  });

  await expect(
    boundedRequest(async () => response, "Late", settled),
  ).resolves.toBe(response);

  expect(vi.getTimerCount()).toBe(0);

  await expect(
    boundedRequest(() => Promise.reject(failure), "Late", settled),
  ).rejects.toBe(failure);

  expect(settled).toHaveBeenLastCalledWith(expect.any(Number), {
    outcome: "error",
    ui_timed_out: false,
  });
});
