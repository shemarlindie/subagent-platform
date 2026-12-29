import { expect, test, vi } from "vitest";

import type { WorkerStatus } from "../../../../shared/providers/types.ts";
import { WorkerCatalogs } from "./worker-catalogs.ts";

const scope = { owner: "alice", provider: "codex" };

const models = ["one", "two"].map((value) => ({
  value,
  displayName: value,
  description: "",
}));

test("expired choices refresh once, stay out of routing and survive incomplete reads", async () => {
  const changed = vi.fn();
  const cache = new WorkerCatalogs(changed);
  const clock = vi.spyOn(Date, "now").mockReturnValue(1);

  const read = (result: WorkerStatus) =>
    cache.read(scope, "refresh", async () => result);

  const first = models.slice(0, 1);
  await read({ models: first, models_partial: true });
  expect(cache.get("alice")).toEqual([]);
  await read({ models });
  clock.mockReturnValue(300_001);
  const pending = Promise.withResolvers<WorkerStatus>();
  const load = vi.fn(() => pending.promise);
  expect((await cache.read(scope, "read", load)).models).toEqual(models);
  expect(cache.get("alice")).toEqual([]);
  expect((await cache.read(scope, "display", load)).models).toEqual(models);
  const explicit = cache.read(scope, "refresh", load);
  expect(load).toHaveBeenCalledTimes(1);
  pending.resolve({ models: first, models_partial: true });
  expect(await explicit).toEqual({ models, models_partial: true });
  expect(changed).toHaveBeenCalledWith("alice");

  expect((await read({ model_discovery_error: "offline" })).models).toEqual(
    models,
  );

  expect((await read({ models: first })).removed_models).toEqual(["two"]);
});

test("revoked linked checkouts cannot republish late results or evict global choices", async () => {
  const cache = new WorkerCatalogs(vi.fn());
  const linked = { ...scope, repository: "/linked", source: "/main" };
  const pending = Promise.withResolvers<WorkerStatus>();
  await cache.read(scope, "read", async () => ({ models }));
  const project = cache.read(linked, "read", () => pending.promise);
  cache.invalidate({ provider: "codex", repository: "/main" });
  pending.resolve({ models });
  expect(await project).toEqual({});
  expect(cache.get("alice")).toEqual([{ provider: "codex", models }]);
});
