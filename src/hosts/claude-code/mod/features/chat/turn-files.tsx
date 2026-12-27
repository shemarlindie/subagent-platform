import type { TurnChanges } from "../../../../../core/shared/changes/turn-changes.ts";
import {
  fileSummary,
  gitSetup,
} from "../../../../../panel/features/tasks/chat/files/file-summary.ts";
import { canOpenTaskFiles } from "../../../../../panel/features/tasks/task-workspace.ts";
import type { Task } from "../../../../../panel/features/tasks/types.ts";
import { Action, IconAction } from "../../ui/action.tsx";
import { Card } from "../../ui/card.tsx";
import { CommandLine } from "../../ui/command-line.tsx";
import { Disclosure, disclosureState } from "../../ui/disclosure.tsx";
import { Box, Text } from "../../ui/elements.ts";
import { Help } from "../../ui/feedback.tsx";
import { Icon } from "../../ui/icon.tsx";
import { RowButton } from "../../ui/row-button.tsx";
import { view } from "../../ui/view.ts";
import {
  commonFolder,
  FileColumns,
  fileLayout,
  TurnFileRow,
} from "./turn-file-row.tsx";

type TurnFilesProps = { task: Task; turn: number; changes: TurnChanges };

/** Up to twelve replies share one drawing, even when every list is expanded. */
const PAGE_SIZE = 10;
// Each reply can already use 5,000 of 95,000 characters. URLs count in full.
const LINK_CHARS = 1800;

export function TurnFiles({ task, turn, changes }: TurnFilesProps) {
  const { local, state } = view();
  const { files } = changes;
  const id = `files-${task.id}-${turn}`;
  const key = `page:${id}`;
  const { open, button } = disclosureState(id, true);
  const pages = Math.ceil(files.length / PAGE_SIZE);
  const page = Math.min(local.get(key, -1), pages - 1);
  const expanded = page >= 0;
  const start = Math.max(0, page) * PAGE_SIZE;

  const { title, totals, row, visible, note, toggle } = fileSummary(changes, {
    open,
    expanded,
    start,
    pageSize: PAGE_SIZE,
  });

  const setup = changes.no_git && gitSetup(task, state.projects);
  const removed = files.length > 0 && task.workspace_removed;

  const notes =
    note || removed ? (
      <Box flexDirection="column" gap="xs">
        {note && <Help>{note}</Help>}
        {setup && (
          <Disclosure
            id={`git-${id}`}
            title="Set up Git"
            quiet
            content={() => (
              <CommandLine label="Run in a terminal" command={setup} />
            )}
          />
        )}
        {removed && <Help>Worktree removed.</Help>}
      </Box>
    ) : null;

  if (!files.length) return notes;

  const layout = fileLayout(totals);
  const folder = visible ? commonFolder(files) : undefined;

  function rows() {
    const workspace = canOpenTaskFiles(state, task)
      ? task.workspace
      : undefined;

    const linkBudget = LINK_CHARS / Math.min(PAGE_SIZE, files.length);

    return (
      <Box flexDirection="column" gap="xs">
        {files.slice(start, start + visible).map((file, index) => (
          <TurnFileRow
            row={row(file)}
            id={`${id}-${start + index}`}
            layout={layout}
            shared={Boolean(folder)}
            workspace={workspace}
            linkBudget={linkBudget}
          />
        ))}
        {toggle && (
          <Box flexWrap="wrap" alignItems="center">
            <Action
              id={`more-${id}`}
              quiet
              label={toggle}
              onPress={() => local.set(key, expanded ? -1 : 0)}
            />
            {expanded && pages > 1 && (
              <Box
                flexGrow={1}
                columnGap="xs"
                alignItems="center"
                justifyContent="flex-end"
              >
                <IconAction
                  id={`prev-${id}`}
                  icon="back"
                  iconSize={10}
                  label="Previous"
                  disabled={page === 0}
                  onPress={() => local.set(key, page - 1)}
                />
                <Text tabular dimColor size="footnote">
                  {`${(page + 1).toLocaleString()} / ${pages.toLocaleString()}`}
                </Text>
                <IconAction
                  id={`next-${id}`}
                  icon="closed"
                  iconSize={10}
                  label="Next"
                  disabled={page + 1 === pages}
                  onPress={() => local.set(key, page + 1)}
                />
              </Box>
            )}
          </Box>
        )}
      </Box>
    );
  }

  return (
    <Card appearance="outline">
      {title && (
        <RowButton {...button(title)}>
          <FileColumns
            layout={layout}
            icon={<Icon name="diff" dim />}
            counts={totals}
            action={<Icon name={open ? "open" : "closed"} size={9} dim />}
          >
            <Box flexDirection="column" flexGrow={1} flexShrink={1}>
              <Text weight="medium" wrap="truncate-end">
                {layout.width(totals) < title.length
                  ? `${files.length.toLocaleString()} files`
                  : title}
              </Text>
              {folder && (
                <Text dimColor size="footnote" wrap="truncate-middle">
                  {folder}
                </Text>
              )}
            </Box>
          </FileColumns>
        </RowButton>
      )}
      {visible > 0 && rows()}
      {notes}
    </Card>
  );
}
