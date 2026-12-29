import type { EventPayloadMap } from "./event-contract.ts";

export type EventType = keyof EventPayloadMap;

/** Events the store can record with an empty object. */
export type OptionalPayloadEvent = {
  [K in EventType]: Record<string, never> extends EventPayloadMap[K]
    ? K
    : never;
}[EventType];

export type EventEmitter = <K extends EventType, D extends EventPayloadMap[K]>(
  type: K,
  data: D,
  occurredAt?: string,
) => void;

export type OpaqueEventEmitter = (
  type: string,
  data: Record<string, unknown>,
  occurredAt?: string,
) => void;

/** Known typed payloads are discriminated separately from opaque events. */
export type EventView =
  | {
      [K in EventType]: {
        kind: "known";
        type: K;
        data: EventPayloadMap[K];
      };
    }[EventType]
  | { kind: "opaque"; type: string; data: Record<string, unknown> };
