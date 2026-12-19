import {
  base64Bytes,
  baseMime,
  fileFormat,
  fileSource,
  type PreviewFile,
} from "../../../../../panel/features/file-preview/file-format.ts";
import { Box, Code, Image, Markdown, Svg } from "../../ui/elements.ts";
import { Help } from "../../ui/feedback.tsx";
import { contentColumns, isTerminal } from "../../ui/view.ts";
import { themedSvg } from "./themed-svg.ts";

/** Each preview page shows one image. */
const MAX_PNG_BYTES = 2 * 1024 * 1024;
export const IMAGE_TOO_LARGE = "This image exceeds the pane’s preview limit.";

/** How tall a picture can draw, in rows. */
const IMAGE_ROWS = 20;

/** A character cell's width over its height. */
const CELL_SHAPE = 0.42;

/** Leave room for file actions below every text preview. */
const SOURCE_CHARS = 40_000;

/** Rows that fit a PNG's shape across the page, from the size in its header. */
function pngRows(png: string, columns: number) {
  const header = atob(png.slice(0, 32));

  const size = (offset: number) =>
    [0, 1, 2, 3].reduce(
      (total, index) => total * 256 + header.charCodeAt(offset + index),
      0,
    );

  const rows = (columns * CELL_SHAPE * size(20)) / size(16);

  return Math.max(1, Math.min(IMAGE_ROWS, Math.ceil(rows)));
}

/** Only fetch image content that the current surface can draw. */
export function imagePreview({
  mime_type,
  bytes = 0,
}: {
  mime_type?: string;
  bytes?: number;
}) {
  if (mime_type === "image/png") {
    return bytes > MAX_PNG_BYTES ? "oversized" : "inline";
  }

  if (mime_type === "image/svg+xml" && !isTerminal()) return "inline";

  return "link";
}

/** A picture where the surface has one, or what it shows. */
function Picture({ file }: { file: PreviewFile }) {
  const mime = baseMime(file);

  if (mime === "image/svg+xml" && !isTerminal()) {
    const source = themedSvg(file.content);

    if (source.length <= 131_072) {
      return <Svg source={source} alt={file.path} />;
    }

    return <Help>This SVG is too large to preview.</Help>;
  }

  if (mime === "image/png") {
    const png = file.content.trim();

    if (base64Bytes(png) > MAX_PNG_BYTES) {
      return <Help>{IMAGE_TOO_LARGE}</Help>;
    }

    const columns = Math.min(80, contentColumns());

    return (
      <Image
        source={{ png }}
        columns={columns}
        rows={pngRows(png, columns)}
        alt={file.path}
      />
    );
  }

  return <Help>Open the file to see this image.</Help>;
}

/** A file's contents in the best form the surface can draw. */
export function FileView({ file }: { file: PreviewFile }) {
  const format = fileFormat(file);
  if (format === "image") return <Picture file={file} />;

  const { code, language, startLine = 1 } = fileSource(file);
  const source = code.slice(0, SOURCE_CHARS);

  let preview;

  if (format === "markdown") {
    preview = <Markdown text={source} />;
  } else if (format === "diff") {
    preview = <Code source={source} format="diff" />;
  } else {
    preview = (
      <Code
        source={source}
        startLine={startLine}
        {...(language ? { language } : {})}
      />
    );
  }

  if (source.length === code.length) return preview;

  return (
    <Box flexDirection="column" gap="xs">
      {preview}
      <Help>Preview truncated. Open the file to read the rest.</Help>
    </Box>
  );
}
