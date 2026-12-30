export const asString = (value: unknown) =>
  typeof value === "string" ? value : undefined;

/** Providers can omit a summary when Activity can recover it from the payload. */
export function payloadSummary(d: Record<string, unknown>) {
  return asString(
    d.text ?? d.summary ?? d.description ?? d.message ?? d.error ?? d.result,
  );
}

export const hasText = (value: unknown): value is string =>
  typeof value === "string" && value.trim().length > 0;

export const errorListText = (errors: unknown) =>
  Array.isArray(errors) ? errors.map(String).join("; ") : undefined;

/** An SDK message or tool result's text: its string content, or the text blocks of its content array. */
export function contentText(content: unknown) {
  if (typeof content === "string") return content;
  if (!Array.isArray(content)) return undefined;

  return content
    .map((block: unknown) =>
      block &&
      typeof block === "object" &&
      (block as { type?: unknown }).type === "text"
        ? (block as { text?: unknown }).text
        : undefined,
    )
    .filter((text): text is string => typeof text === "string" && !!text)
    .join("\n");
}
