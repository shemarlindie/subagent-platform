import assert from "node:assert/strict";

import { test } from "vitest";

import {
  previewEvents,
  previewTasks,
} from "../../../../dev/panel/scenarios/fixtures.ts";
import { decodedEvent } from "../events/decode.ts";
import type { Event } from "../events/types.ts";
import { statuses } from "./model.ts";
import { panelTask } from "./task-list.ts";

test("list summaries show the latest failure or rate limit until work resumes or stops", () => {
  for (const [title, expected] of [
    [
      "Live: waiting for a rate limit",
      { text: "Waiting for rate limit reset", state: "info" },
    ],
    [
      "Live: provider failure",
      { text: "Context compaction failed", state: "failed" },
    ],
  ] as const) {
    const task = previewTasks.find((task) => task.title === title);
    assert.ok(task);
    const events = previewEvents.filter((event) => event.task_id === task.id);
    assert.deepEqual(panelTask(task, events).live_activity, expected);

    const continued: Event = decodedEvent({
      id: Math.max(...events.map((event) => event.id)) + 1,
      task_id: task.id,
      timestamp: task.updated_at,
      type: "task.started",
      data: { turn: 2 },
    });

    assert.deepEqual(panelTask(task, [...events, continued]).live_activity, {
      text: "Working",
      state: "running",
    });

    for (const status of statuses) {
      if (status === "running") continue;

      assert.equal(
        panelTask({ ...task, status }, events).live_activity,
        undefined,
      );
    }

    assert.equal("live_activity" in task, false);
  }
});
