import type { TurnChanges } from "../../../../../core/shared/changes/turn-changes.ts";
import {
  fileCount,
  gitSetup,
  moreFiles,
  recordingNote,
  VISIBLE_FILES,
} from "../../../../../panel/features/tasks/chat/files/file-summary.ts";
import { canOpenTaskFiles } from "../../../../../panel/features/tasks/task-workspace.ts";
import type { Task } from "../../../../../panel/features/tasks/types.ts";
import { Action } from "../../ui/action.tsx";
import { Card } from "../../ui/card.tsx";
import { CommandLine } from "../../ui/command-line.tsx";
import { Disclosure } from "../../ui/disclosure.tsx";
import { Box, Text } from "../../ui/elements.ts";
import { Help } from "../../ui/feedback.tsx";
import { contentColumns, isTerminal, view } from "../../ui/view.ts";
import {
  commonFolder,
  Counts,
  countWidths,
  TurnFileRow,
} from "./turn-file-row.tsx";

type TurnFilesProps = { task: Task; turn: number; changes: TurnChanges };

/** Up to twelve replies share one drawing, even when every list is expanded. */
const PAGE_SIZE = 10;

export function TurnFiles({ task, turn, changes }: TurnFilesProps) {
  const { local, state } = view();
  const { files } = changes;
  const id = `files-${task.id}-${turn}`;
  const key = `page:${id}`;
  const setup = changes.no_git && gitSetup(task, state.projects);

  function notes(visible: number, start = 0) {
    const note = recordingNote(changes, visible, start);
    const removed = files.length > 0 && task.workspace_removed;
    if (!note && !removed) return null;

    return (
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
    );
  }

  function rows() {
    const page = Math.min(
      local.get(key, -1),
      Math.ceil(files.length / PAGE_SIZE) - 1,
    );

    const expanded = page >= 0;
    const start = Math.max(0, page) * PAGE_SIZE;

    const pageFiles = files.slice(start, start + PAGE_SIZE);
    const visible = expanded ? pageFiles : pageFiles.slice(0, VISIBLE_FILES);

    const wide = contentColumns() >= 56;
    const folder = !wide && commonFolder(files);
    const widths = countWidths(changes);
    const links = isTerminal() && canOpenTaskFiles(state, task);

    return (
      <Box flexDirection="column" gap="xs">
        {folder && (
          <Text dimColor size="footnote" wrap="truncate-middle">
            {folder}
          </Text>
        )}
        {visible.map((file, index) => (
          <TurnFileRow
            id={`${id}-${start + index}`}
            file={file}
            wide={wide}
            shared={Boolean(folder)}
            widths={widths}
            links={links}
          />
        ))}
        {files.length > VISIBLE_FILES && (
          <Box flexWrap="wrap" gap="xs">
            <Action
              id={`more-${id}`}
              quiet
              label={expanded ? "Show less" : moreFiles(pageFiles.length)}
              onPress={() => local.set(key, expanded ? -1 : 0)}
            />
            {start > 0 && (
              <Action
                id={`prev-${id}`}
                quiet
                label="Previous files"
                onPress={() => local.set(key, page - 1)}
              />
            )}
            {expanded && start + pageFiles.length < files.length && (
              <Action
                id={`next-${id}`}
                quiet
                label="Next files"
                onPress={() => local.set(key, page + 1)}
              />
            )}
          </Box>
        )}
        {notes(visible.length, start)}
      </Box>
    );
  }

  if (!files.length) return notes(0);

  return (
    <Card appearance="outline">
      {files.length === 1 ? (
        rows()
      ) : (
        <Disclosure
          id={id}
          initiallyOpen
          title={fileCount(changes)}
          detail={<Counts counts={changes} />}
          content={rows}
          collapsed={() => notes(0)}
        />
      )}
    </Card>
  );
}
