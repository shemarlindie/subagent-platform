import type { EventEmitter } from "node:events";

import { logError } from "../../../platform/logging/logger.ts";

/** A failed subscriber must not interrupt the worker or other subscribers. */
export function publishListeners(
  bus: EventEmitter,
  name: "event" | "change" | "draft",
  ...args: unknown[]
) {
  for (const listener of bus.rawListeners(name)) {
    try {
      listener.apply(bus, args);
    } catch (error) {
      logError("store.listener_failed", error, { listener: name });
    }
  }
}
