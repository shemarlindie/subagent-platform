type MessagePart = string | { code: string };

export type FormattedMessage = {
  /** Plain text for consumers that don't render formatting. */
  message: string;
  message_parts?: MessagePart[];
};

/**
 * Build a message with inline formatting and a plain text fallback.
 * Used in worker readiness notices to highlight commands and paths.
 */
export function formattedMessage(...parts: MessagePart[]) {
  return {
    message: parts
      .map((part) => (typeof part === "string" ? part : part.code))
      .join(""),
    message_parts: parts,
  };
}
