// A list item can open a fence. Only a bare marker can close one.
const OPEN = /^\s*(?:(?:[-*+]|\d{1,9}[.)])\s+)*(`{3,}|~{3,})(.*)/;
const CLOSE = /^\s*(`{3,}|~{3,})\s*$/;

// Indented content and list items can belong to the block before a blank line.
const CONTINUATION = /^(\s|[-*+](\s|$)|\d{1,9}[.)](\s|$))/;

// Definitions and links to headings need a single set of ids for the reply.
const CROSS_REFERENCE = /^ {0,3}\[[^\]]+\]:|\]\(\s*<?#/m;

/** The boundaries of runs of blank lines outside code fences. */
function blankLines(text: string) {
  const blanks: { before: number; after: number }[] = [];
  let fence: string | undefined;

  // Only lines ending in a newline are finished. The last line may still grow.
  for (let start = 0, next; (next = text.indexOf("\n", start)) !== -1;) {
    const line = text.slice(start, next);
    const [, marker, info] = (fence ? CLOSE : OPEN).exec(line) ?? [];

    if (fence) {
      if (marker && marker[0] === fence[0] && marker.length >= fence.length) {
        fence = undefined;
      }
    } else if (marker) {
      // A backtick fence cannot have a backtick in its info string.
      if (marker[0] === "~" || !info?.includes("`")) fence = marker;
    } else if (/^ {0,3}\r?$/.test(line)) {
      // Four spaces or a tab can still belong to indented code.
      const previous = blanks.at(-1);

      if (previous?.after === start) previous.after = next + 1;
      else blanks.push({ before: start, after: next + 1 });
    }

    start = next + 1;
  }

  return blanks;
}

// Only drop the line ending. Trailing spaces can be part of indented code.
function finished(text: string, start: number, end: number) {
  return text.slice(start, end).replace(/\r?\n$/, "");
}

/**
 * The text up to its last finished paragraph: the last blank line outside a
 * code fence. A code block shows once it closes and a blank line follows.
 */
export function completeParagraphs(text: string) {
  const shown = finished(text, 0, blankLines(text).at(-1)?.before ?? 0);

  return shown.trim() ? shown : "";
}

/**
 * The text split where its parts render the same separately as together, so a
 * streamed message parses each finished part once. A part ends at a blank line
 * outside a code fence, unless indented content or a list item follows. Text
 * with a definition or a link to a heading stays whole.
 */
export function markdownParts(text: string) {
  if (CROSS_REFERENCE.test(text)) return [text];
  const parts: string[] = [];
  let start = 0;

  for (const { before, after } of blankLines(text)) {
    if (CONTINUATION.test(text.slice(after))) continue;
    if (before > start) parts.push(finished(text, start, before));
    start = after;
  }

  if (start < text.length) parts.push(text.slice(start));

  return parts;
}
