import type {
  Draft,
  DraftUpdate,
} from "../../../../../core/shared/tasks/conversation/drafts.ts";

/** The selected task's message being written, as streamed so far. */
export type DraftState = Draft & { task: string };

/** A gap needs a full read. Offset zero starts or replaces the draft. */
export function appendDraft(
  current: DraftState | undefined,
  {
    task_id: task,
    message_id,
    offset,
    text,
  }: Extract<DraftUpdate, { offset: number }>,
): DraftState | undefined {
  if (offset === 0) return { task, message_id, text };

  if (
    current?.task === task &&
    current.message_id === message_id &&
    current.text.length === offset
  ) {
    return { ...current, text: current.text + text };
  }

  return undefined;
}
