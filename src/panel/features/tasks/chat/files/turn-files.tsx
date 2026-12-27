import { Collapsible } from "@base-ui/react/collapsible";
import {
  createContext,
  useContext,
  useLayoutEffect,
  useRef,
  useState,
} from "react";

import type { TurnChanges } from "../../../../../core/shared/changes/turn-changes.ts";
import { Chevron } from "../../../../shared/components/chevron.tsx";
import { CopyableCode } from "../../../../shared/components/command-line/copyable-code.tsx";
import { Icon } from "../../../../shared/components/icons/icons.tsx";
import { FileLinkContext } from "../../../file-preview/markdown/file-link-context.ts";
import {
  fileCount,
  moreFiles,
  recordingNote,
  VISIBLE_FILES,
} from "./file-summary.ts";
import { Counts, TurnFileRow } from "./turn-file-row.tsx";

type TurnFilesProps = { changes: TurnChanges };

export const TurnFilesContext = createContext<{
  removed?: boolean;
  command?: string;
  onResize?: () => void;
}>({});

function GitSetup({ command }: { command: string }) {
  return (
    <Collapsible.Root>
      <Collapsible.Trigger className="turn-files-setup">
        Set up Git <Chevron size={10} />
      </Collapsible.Trigger>
      <Collapsible.Panel>
        <CopyableCode text={command} copyLabel="Copy Git setup command" />
      </Collapsible.Panel>
    </Collapsible.Root>
  );
}

/** File facts arrive with the message. Opening a row is the only workspace read. */
export function TurnFiles({ changes }: TurnFilesProps) {
  const { files } = changes;
  const [open, setOpen] = useState(true);
  const [all, setAll] = useState(false);
  const openFile = useContext(FileLinkContext);

  const { removed, command, onResize } = useContext(TurnFilesContext);
  const unavailable = removed && files.length > 0;
  const multiple = files.length > 1;
  const expandedLimit = all ? Infinity : VISIBLE_FILES;
  const limit = multiple && !open ? 0 : expandedLimit;
  const previous = useRef(limit);

  useLayoutEffect(() => {
    if (previous.current !== limit) onResize?.();
    previous.current = limit;
  }, [limit, onResize]);

  const visible = files.length > limit ? files.slice(0, limit) : files;
  const note = recordingNote(changes, visible.length);

  const notes = (note || unavailable) && (
    <div className="turn-files-note">
      {note && <div>{note}</div>}
      {changes.no_git && command && <GitSetup command={command} />}
      {unavailable && (
        <div>Files can’t be opened because the worktree was removed.</div>
      )}
    </div>
  );

  if (!files.length) return notes || null;

  const rows = visible.map((file) => (
    <TurnFileRow key={file.path} file={file} openFile={openFile} />
  ));

  if (!multiple) {
    return (
      <div className="turn-files turn-files-single">
        {rows}
        {notes}
      </div>
    );
  }

  return (
    <Collapsible.Root className="turn-files" open={open} onOpenChange={setOpen}>
      <Collapsible.Trigger className="turn-files-header">
        <Icon name="copy" size={14} />
        <span>{fileCount(changes)}</span>
        <Counts {...changes} />
        <Chevron size={11} />
      </Collapsible.Trigger>
      <Collapsible.Panel>
        <div className="turn-files-list">{rows}</div>
        {files.length > VISIBLE_FILES && (
          <button
            type="button"
            className="turn-files-more"
            aria-expanded={all}
            onClick={() => setAll(!all)}
          >
            {all ? "Show less" : moreFiles(files.length)} <Chevron size={10} />
          </button>
        )}
      </Collapsible.Panel>
      {notes}
    </Collapsible.Root>
  );
}
