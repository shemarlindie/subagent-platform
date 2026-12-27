import type { TurnFile } from "../../../../../core/shared/changes/turn-changes.ts";
import {
  countColumns,
  fileParts,
  type CountsProps,
} from "../../../../../panel/features/tasks/chat/files/file-summary.ts";
import { Action } from "../../ui/action.tsx";
import { CopyButton } from "../../ui/copy-button.tsx";
import { Box, Text } from "../../ui/elements.ts";
import { Help } from "../../ui/feedback.tsx";
import { inspect } from "../inspector/preview.ts";

/** Align the counts in rows and let the smaller totals sit next to the title. */
export function Counts(props: CountsProps) {
  return (
    <Box columnGap={1} flexShrink={0}>
      {countColumns(props).map(({ label, width, kind }) => (
        <Box
          width={width}
          justifyContent={kind === "add" ? "flex-end" : "flex-start"}
        >
          <Text
            tabular
            size={width ? "body" : "footnote"}
            weight="medium"
            color={kind === "add" ? "success" : "error"}
          >
            {label}
          </Text>
        </Box>
      ))}
    </Box>
  );
}

// The engine counts text before truncating it to the width of its column.
const displayPart = (text: string) =>
  text.replace(/^(.{24}).+(.{24})$/su, "$1…$2");

/** Only suppress repeated directories if every file has the same one. */
export function commonFolder(files: TurnFile[]) {
  const first = files[0];
  if (!first || files.length < 2) return;
  const { folder } = fileParts(first.path);

  return folder && files.every((file) => fileParts(file.path).folder === folder)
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
  const { name, folder } = fileParts(path);
  const deleted = status === "deleted";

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
            <Text
              weight="medium"
              wrap="truncate-middle"
              dimColor={deleted}
              strikethrough={deleted}
            >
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
      {links && !deleted && (
        <Action
          id={`link-${id}`}
          quiet
          label="Link"
          onPress={() => inspect({ kind: "task-file", path })}
        />
      )}
      {file.incomplete ? (
        <Box flexShrink={0}>
          <Help>Not recorded</Help>
        </Box>
      ) : (
        <Counts counts={file} widths={widths} />
      )}
      <CopyButton id={`copy-${id}`} text={path} label="Copy path" />
    </Box>
  );
}
