import assert from "node:assert/strict";

import type { SDKMessage } from "@anthropic-ai/claude-agent-sdk";

import { testTask } from "../../../../../tests/support/task.ts";
import { claudeActivityPresentation } from "../../../../providers/claude/service/events/activity.ts";
import { decodedEvent } from "../../events/decode.ts";
import { type Event } from "../../events/types.ts";
import type { Task } from "../model.ts";
import { groupActivity } from "./activity-timeline.ts";

export function singleGroup(events: Event[]) {
  const groups = groupActivity(events);
  assert.equal(groups.length, 1);
  const [group] = groups;
  assert.ok(group);

  return group;
}

export function event(
  id: number,
  type: string,
  data: Record<string, unknown> = {},
): Event {
  return decodedEvent({
    id,
    type,
    data:
      type === "claude.activity" || data.raw_response
        ? {
            ...data,
            activity: claudeActivityPresentation({
              type,
              data,
              rawResponse: data.raw_response as SDKMessage | undefined,
            }),
          }
        : data,
    task_id: "host-task",
    timestamp: new Date(id * 1000).toISOString(),
  });
}

export function sdk(
  id: number,
  subtype: string,
  data: Record<string, unknown> = {},
) {
  return event(id, "claude.activity", { type: "system", subtype, ...data });
}

export function task(status: Task["status"]): Task {
  return testTask({
    id: "host-task",
    worker_profile: "reviewer",
    owner: "owner",
    status,
    created_at: "",
    updated_at: "",
  });
}

export function stream(
  id: number,
  wire: Record<string, unknown>,
  parent: string | null = null,
) {
  return event(id, "claude.activity", {
    type: "stream_event",
    parent_tool_use_id: parent,
    event: wire,
  });
}
