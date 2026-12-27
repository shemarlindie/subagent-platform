import type { TurnFile } from "../../../../../core/shared/changes/turn-changes.ts";
import { Action } from "../../ui/action.tsx";
import { CopyButton } from "../../ui/copy-button.tsx";
import { Box, Text } from "../../ui/elements.ts";
import { Help } from "../../ui/feedback.tsx";
import { inspect } from "../inspector/preview.ts";

type LineCounts = Pick<TurnFile, "additions" | "deletions">;

const labels = ({ additions, deletions }: LineCounts) => [
  additions ? `+${additions}` : "",
  deletions ? `−${deletions}` : "",
];

/** The totals hold the longest labels. Leave room for signs wider than a digit. */
export const countWidths = (totals: LineCounts) =>
  labels(totals).map((label) => (label ? label.length + 1 : 0));

type CountsProps = { counts: LineCounts; widths?: number[] };

/** Align the counts in rows and let the smaller totals sit next to the title. */
export function Counts({ counts, widths }: CountsProps) {
  return (
    <Box columnGap={1} flexShrink={0}>
      {labels(counts).map((label, index) =>
        label || widths?.[index] ? (
          <Box width={widths?.[index]} justifyContent="flex-end">
            <Text
              tabular
              size={widths ? "body" : "footnote"}
              weight="medium"
              color={index ? "error" : "success"}
            >
              {label}
            </Text>
          </Box>
        ) : null,
      )}
    </Box>
  );
}

// The engine counts text before truncating it to the width of its column.
const displayPart = (text: string) =>
  text.replace(/^(.{24}).+(.{24})$/su, "$1…$2");

const folderOf = (path: string) => path.slice(0, path.lastIndexOf("/") + 1);

/** Only suppress repeated directories if every file has the same one. */
export function commonFolder(files: TurnFile[]) {
  const first = files[0];
  if (!first || files.length < 2) return;
  const folder = folderOf(first.path);

  return folder && files.every((file) => folderOf(file.path) === folder)
    ? displayPart(folder)
    : undefined;
}

type FileRowProps = {
  id: string;
  file: TurnFile;
  wide: boolean;
  shared: boolean;
  widths: number[];
  links: boolean;
};

/** Keep the filename readable before spending space on the folder. */
export function TurnFileRow({
  id,
  file,
  wide,
  shared,
  widths,
  links,
}: FileRowProps) {
  const { path, status, source } = file;
  const folder = folderOf(path);
  const name = path.slice(folder.length);

  const note = [
    status !== "modified" && status,
    source === "command" && "command",
  ]
    .filter(Boolean)
    .join(" · ");

  const directory = !shared && folder && (
    <Text dimColor size={wide ? "body" : "footnote"} wrap="truncate-middle">
      {displayPart(folder)}
    </Text>
  );

  return (
    <Box columnGap={1} alignItems="center">
      <Box flexGrow={1} flexShrink={1} flexDirection="column">
        <Box flexShrink={1} alignItems="center">
          {wide && directory && <Box flexShrink={100}>{directory}</Box>}
          <Box flexShrink={1}>
            <Text weight="medium" wrap="truncate-middle">
              {displayPart(name)}
            </Text>
          </Box>
          {wide && note && (
            <Box paddingLeft={1} flexShrink={0}>
              <Help>{note}</Help>
            </Box>
          )}
        </Box>
        {!wide && directory}
        {!wide && note && <Help>{note}</Help>}
      </Box>
      {file.incomplete ? (
        <Box flexShrink={0}>
          <Help>Not recorded</Help>
        </Box>
      ) : (
        <Counts counts={file} widths={widths} />
      )}
      {links && status !== "deleted" && (
        <Action
          id={`link-${id}`}
          quiet
          label="Link"
          onPress={() => inspect({ kind: "task-file", path })}
        />
      )}
      <CopyButton id={`copy-${id}`} text={path} label="Copy path" />
    </Box>
  );
}
