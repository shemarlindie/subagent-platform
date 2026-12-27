import type { RenderChildren } from "claude-code";
import cliTruncate from "cli-truncate";
import stringWidth from "string-width";

import type {
  FileLine,
  FileRow,
} from "../../../../../panel/features/tasks/chat/files/file-summary.ts";
import { Action } from "../../ui/action.tsx";
import { Box, Markdown, Text } from "../../ui/elements.ts";
import { Help } from "../../ui/feedback.tsx";
import { Icon } from "../../ui/icon.tsx";
import { MARK_COLUMNS } from "../../ui/marked.tsx";
import { rowInset } from "../../ui/row-button.tsx";
import { contentColumns, isRoomy, isTerminal, view } from "../../ui/view.ts";
import { fileLink } from "../files/worker-markdown.tsx";
import { inspect } from "../inspector/preview.ts";

function Counts({ counts }: FileLine) {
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
// The drawing budget includes text the surface would truncate.
const MAX_LABEL = 49;

/** Limit cli-truncate's scan to the last few directories when they fill the label. */
function folderTail(folder: string) {
  const start = folder.lastIndexOf("/", folder.length - MAX_LABEL - 1);
  if (start <= 0) return folder;

  const tail = folder.slice(start);

  return stringWidth(tail) > MAX_LABEL ? tail : folder;
}

/** Choose one layout for the card. Markdown links have no truncation mode. */
export function fileLayout(header: FileLine) {
  const columns = contentColumns() - GUTTERS;

  function available(counts: FileLine["counts"]) {
    const used =
      typeof counts === "string"
        ? counts.length + 1
        : counts.reduce((sum, column) => sum + column.width + 1, 0);

    return columns - used;
  }

  const stacked = available(header.counts) < 12;
  const inline = isRoomy();

  return (line: FileLine, compact?: string) => {
    const { title, counts } = line;
    const folder = folderTail(line.folder);
    const room = stacked ? columns : available(counts);

    const reserve =
      inline && folder
        ? Math.min(stringWidth(folder), Math.floor(room / 3)) + 1
        : 0;

    const width = Math.min(MAX_LABEL, Math.max(5, room - reserve));

    const label =
      compact && stringWidth(title) > width
        ? compact
        : cliTruncate(title, width, { position: "middle" });

    const remaining = Math.min(
      MAX_LABEL,
      room - (inline ? stringWidth(label) + 1 : 0),
    );

    return {
      title: label,
      folder: cliTruncate(folder, remaining, { position: "start" }),
      counts,
      inline,
      stacked,
    };
  };
}

type FileLayout = ReturnType<typeof fileLayout>;

type FileColumnsProps = {
  line: ReturnType<FileLayout>;
  children: RenderChildren;
  icon: RenderChildren;
  action: RenderChildren;
};

export function FileColumns({
  line,
  children,
  icon,
  action,
}: FileColumnsProps) {
  return (
    <Box flexDirection="column" flexGrow={1} flexShrink={1}>
      <Box alignItems="center" columnGap="xs">
        <Box width={2} flexShrink={0}>
          {icon}
        </Box>
        <Box
          flexGrow={1}
          flexShrink={1}
          flexDirection={line.inline ? "row" : "column"}
          alignItems={line.inline ? "center" : "flex-start"}
          columnGap="xs"
        >
          {children}
          {line.folder && (
            <Box width={line.inline ? 0 : "100%"} flexGrow={1}>
              <Text dimColor size="footnote" wrap="truncate-middle">
                {line.folder}
              </Text>
            </Box>
          )}
        </Box>
        {!line.stacked && <Counts {...line} />}
        <Box width={2} flexShrink={0} justifyContent="center">
          {action}
        </Box>
      </Box>
      {line.stacked && (
        <Box paddingLeft={MARK_COLUMNS}>
          <Counts {...line} />
        </Box>
      )}
    </Box>
  );
}

const tones = {
  added: "success",
  deleted: "error",
  modified: undefined,
} as const;

type FileRowProps = {
  id: string;
  row: FileRow;
  layout: FileLayout;
  workspace?: string;
  linkBudget: number;
};

export function TurnFileRow({
  id,
  row,
  layout,
  workspace,
  linkBudget,
}: FileRowProps) {
  const { path, status } = row;
  const deleted = status === "deleted";
  const canOpen = workspace && !deleted;
  const line = layout(row);

  function filename() {
    if (!canOpen) {
      return (
        <Text
          weight="medium"
          wrap="truncate-middle"
          dimColor={deleted}
          strikethrough={deleted}
        >
          {line.title}
        </Text>
      );
    }

    if (view().surface === "desktop") {
      const link = fileLink(`${workspace}/${path}`, line.title);
      if (link.length <= linkBudget) return <Markdown text={link} />;
    }

    return (
      <Action
        id={`link-${id}`}
        label={line.title}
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
        line={line}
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
      </FileColumns>
    </Box>
  );
}
