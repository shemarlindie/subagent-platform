type MessagePart = string | { code: string };

export type FormattedMessage = {
  /** Plain text for consumers that don't render formatting. */
  message: string;
  message_parts?: MessagePart[];
};

/** Combine text and inline code into a message with a plain text fallback. */
export function formattedMessage(...parts: MessagePart[]) {
  return {
    message: parts
      .map((part) => (typeof part === "string" ? part : part.code))
      .join(""),
    message_parts: parts,
  };
}
