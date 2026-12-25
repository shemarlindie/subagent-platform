// @vitest-environment jsdom
import assert from "node:assert/strict";

import { act, renderHook, waitFor } from "@testing-library/react";
import { onTestFinished, test, vi } from "vitest";

import { ControllerContext } from "../../app/state/controller-context.tsx";
import {
  deferred,
  flush,
  setup,
} from "../../app/state/controller-test-harness.ts";
import type { Controller } from "../../app/state/controller.ts";
import { useProjectWorkers } from "./use-project-workers.ts";

const worker = (ready: boolean) => ({
  provider: "claude",
  profiles: [],
  capabilities: {},
  readiness: { ready, details: {} },
});

const renderWorkers = (controller: Controller) =>
  renderHook(() => useProjectWorkers("/repo"), {
    wrapper: ({ children }) => (
      <ControllerContext.Provider value={controller}>
        {children}
      </ControllerContext.Provider>
    ),
  });

test("global workers arriving during a folder's first read ask again", async () => {
  const { controller, transport } = setup();

  let ready = false;
  const firstRead = deferred<unknown>();

  transport.handler = (name, args) => {
    if (name !== "list_workers") return undefined;
    if (args.repository && !ready) return firstRead.promise;

    return [worker(ready)];
  };

  await controller.start();

  const { result } = renderWorkers(controller);

  // Claude becomes ready while the folder's record is still empty.
  ready = true;
  await controller.refresh();
  firstRead.resolve([]);
  await flush();

  await waitFor(() => assert.equal(result.current.pending, false));
  assert.equal(result.current.workers[0]?.readiness?.ready, true);
});

test("signing in unblocks an open form whose panel has no project", async () => {
  const { controller, transport } = setup();
  let signedIn = false;

  transport.handler = (name, args) =>
    name === "list_workers"
      ? [worker(signedIn || !args.repository)]
      : undefined;

  await controller.start();
  vi.useFakeTimers();
  onTestFinished(() => void vi.useRealTimers());

  const { result } = renderWorkers(controller);

  await act(() => vi.advanceTimersByTimeAsync(0));
  assert.equal(result.current.workers[0]?.readiness?.ready, false);

  signedIn = true;
  await act(() => vi.advanceTimersByTimeAsync(10_000));
  assert.equal(result.current.workers[0]?.readiness?.ready, true);
});
