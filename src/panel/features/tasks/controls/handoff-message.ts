import type { Task } from "../types.ts";

const excerpt = (text: string, max: number) =>
  text.length > max ? `${text.slice(0, max)}… (truncated)` : text;

export function handoffMessage(
  task: Task,
  reply?: { id: string; text?: string },
) {
  const request = reply ? "Help me with this reply from" : "Review";
  const id = `task_id=${JSON.stringify(task.id)}`;

  const read = reply
    ? `Read the selected reply with get_message using ${id} and message_id=${JSON.stringify(reply.id)}.`
    : `Read the conversation with list_messages using ${id}. Send follow-ups with send_message.`;

  const details = [
    `${request} delegated task ${task.id}: ${task.title} (${task.provider}, ${task.status}).`,
    `Get current task state with get_task using ${id}. ${read}`,
    "Check the turn’s file summary and any recording gaps. Inspect the workspace within your permissions before proposing or applying changes.",
    "",
    `Repository: ${task.repository}`,
    `Revision: ${task.revision}`,
  ];

  if (task.branch) details.push(`Branch: ${task.branch}`);

  if (reply) {
    if (reply.text !== undefined) {
      details.push(`Selected reply excerpt: ${excerpt(reply.text, 5000)}`);
    }
  } else {
    const latest = task.reply?.text;

    details.push(
      `Description excerpt: ${excerpt(task.description, 1500)}`,
      `Latest reply excerpt: ${latest === undefined ? "No reply yet." : excerpt(latest, 2500)}`,
    );
  }

  return details.join("\n");
}
