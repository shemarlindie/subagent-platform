/** Escape text inside HTML or XML elements. Attribute values need separate quoting. */
export function escapeMarkupText(text: string) {
  return text
    .replaceAll("&", "&amp;")
    .replaceAll("<", "&lt;")
    .replaceAll(">", "&gt;");
}
