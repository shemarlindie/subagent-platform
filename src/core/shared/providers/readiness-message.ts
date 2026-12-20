type MessagePart = string | { code: string };

export type ReadinessMessage = {
  /** What is wrong and how to fix it, when not ready. */
  message: string;
  /** The same message with commands and paths marked by the provider. */
  message_parts?: MessagePart[];
};

/** Build plain text for errors and diagnostics from the same parts the panels display. */
export function readinessMessage(...parts: MessagePart[]) {
  return {
    message: parts
      .map((part) => (typeof part === "string" ? part : part.code))
      .join(""),
    message_parts: parts,
  };
}
