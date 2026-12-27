import type { RenderChildren } from "claude-code";
import cliTruncate from "cli-truncate";

import type { TurnFile } from "../../../../../core/shared/changes/turn-changes.ts";
import {
  fileParts,
  type CountsProps,
  type FileRow,
  type FileSummary,
} from "../../../../../panel/features/tasks/chat/files/file-summary.ts";
import { Action } from "../../ui/action.tsx";
import { Box, Markdown, Text } from "../../ui/elements.ts";
import { Help } from "../../ui/feedback.tsx";
import { Icon } from "../../ui/icon.tsx";
import { MARK_COLUMNS } from "../../ui/marked.tsx";
import { rowInset } from "../../ui/row-button.tsx";
import { contentColumns, isTerminal, view } from "../../ui/view.ts";
import { fileLink, fileUrl } from "../files/worker-markdown.tsx";
import { inspect } from "../inspector/preview.ts";

function Counts({ counts }: CountsProps) {
  return (
    <Box columnGap={1} flexShrink={0}>
      {typeof counts === "string" ? (
        <Help>{counts}</Help>
      ) : (
        counts.map(({ label, width, kind }) => (
          <Box width={width}>
            <Text
              tabular
              weight="medium"
              color={kind === "add" ? "success" : "error"}
            >
              {label}
            </Text>
          </Box>
        ))
      )}
    </Box>
  );
}

// The outline, padding, source icon and chevron occupy ten columns.
const GUTTERS = 10;

/** Choose one layout for the card. Markdown links have no truncation mode. */
export function fileLayout(totals: FileSummary["totals"]) {
  const columns = contentColumns() - GUTTERS;

  function available(counts: FileRow["counts"]) {
    const used =
      typeof counts === "string"
        ? counts.length + 1
        : counts.reduce((sum, column) => sum + column.width + 1, 0);

    return columns - used;
  }

  const stacked = available(totals) < 12;

  return {
    stacked,
    width: (counts: FileRow["counts"]) =>
      stacked ? columns : available(counts),
  };
}

type FileColumnsProps = CountsProps & {
  layout: ReturnType<typeof fileLayout>;
  children: RenderChildren;
  icon: RenderChildren;
  action: RenderChildren;
};

export function FileColumns({
  counts,
  children,
  icon,
  action,
  layout,
}: FileColumnsProps) {
  return (
    <Box flexDirection="column" flexGrow={1} flexShrink={1}>
      <Box alignItems="center" columnGap="xs">
        <Box width={2} flexShrink={0}>
          {icon}
        </Box>
        <Box flexGrow={1} flexShrink={1} alignItems="center" columnGap="xs">
          {children}
        </Box>
        {!layout.stacked && <Counts counts={counts} />}
        <Box width={2} flexShrink={0} justifyContent="center">
          {action}
        </Box>
      </Box>
      {layout.stacked && (
        <Box paddingLeft={MARK_COLUMNS}>
          <Counts counts={counts} />
        </Box>
      )}
    </Box>
  );
}

// The engine counts the full text even when the surface truncates it.
const displayFolder = (folder: string) =>
  folder.replace(/^(.{24}).+(.{24})$/su, "$1…$2");

/** Only suppress repeated directories if every file has the same one. */
export function commonFolder(files: TurnFile[]) {
  const first = files[0];
  if (!first || files.length < 2) return;
  const { folder } = fileParts(first.path);

  return folder && files.every((file) => fileParts(file.path).folder === folder)
    ? displayFolder(folder)
    : undefined;
}

const tones = {
  added: "success",
  deleted: "error",
  modified: undefined,
} as const;

type FileRowProps = {
  id: string;
  row: FileRow;
  layout: ReturnType<typeof fileLayout>;
  shared: boolean;
  workspace?: string;
  linkBudget: number;
};

export function TurnFileRow({
  id,
  row,
  layout,
  shared,
  workspace,
  linkBudget,
}: FileRowProps) {
  const { path, name, status, counts } = row;
  const deleted = status === "deleted";
  const canOpen = workspace && !deleted;
  const folder = shared ? "" : row.folder;
  const width = layout.width(counts) - (folder ? 6 : 0);

  const label = cliTruncate(name, Math.max(5, Math.min(49, width)), {
    position: "middle",
  });

  function filename() {
    if (!canOpen) {
      return (
        <Text
          weight="medium"
          wrap="truncate-middle"
          dimColor={deleted}
          strikethrough={deleted}
        >
          {label}
        </Text>
      );
    }

    if (view().surface === "desktop") {
      const link = fileLink(label, fileUrl(`${workspace}/${path}`));
      if (link.length <= linkBudget) return <Markdown text={link} />;
    }

    return (
      <Action
        id={`link-${id}`}
        label={label}
        quiet
        onPress={() => inspect({ kind: "task-file", path })}
      />
    );
  }

  const hover = canOpen
    ? { scope: id, backgroundColor: "rgba(149, 149, 149, 0.12)" }
    : undefined;

  return (
    <Box
      paddingLeft={rowInset()}
      paddingRight="xs"
      paddingY={isTerminal() ? 0 : 0.25}
    >
      <FileColumns
        counts={counts}
        layout={layout}
        icon={
          <Icon
            name={row.icon}
            alt={row.description}
            dim={status === "modified"}
            tone={tones[status]}
          />
        }
        action={
          canOpen && (
            <Box display="none" hover={{ scope: id, display: "flex" }}>
              <Icon name="arrow-up-right" size={8} dim />
            </Box>
          )
        }
      >
        <Box flexShrink={1} hover={hover}>
          {filename()}
        </Box>
        {folder && (
          <Box width={0} flexGrow={1}>
            <Text dimColor size="footnote" wrap="truncate-middle">
              {displayFolder(folder)}
            </Text>
          </Box>
        )}
      </FileColumns>
    </Box>
  );
}
