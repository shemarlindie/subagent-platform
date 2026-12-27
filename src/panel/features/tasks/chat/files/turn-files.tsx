import { Collapsible } from "@base-ui/react/collapsible";
import {
  createContext,
  useContext,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
  type ReactNode,
  type RefObject,
} from "react";

import type { TurnChanges } from "../../../../../core/shared/changes/turn-changes.ts";
import { Chevron } from "../../../../shared/components/chevron.tsx";
import { CopyableCode } from "../../../../shared/components/command-line/copyable-code.tsx";
import { Icon } from "../../../../shared/components/icons/icons.tsx";
import { MotionContent } from "../../../../shared/components/motion/motion-content.tsx";
import { Presence } from "../../../../shared/components/motion/presence.tsx";
import {
  countWidths,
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
  disclosure?: RefObject<HTMLElement | null>;
}>({});

function useFileDisclosure(initiallyOpen = false) {
  const { disclosure } = useContext(TurnFilesContext);
  const ref = useRef<HTMLDivElement>(null);
  const [open, setOpen] = useState(initiallyOpen);

  function onOpenChange(next: boolean) {
    if (disclosure) disclosure.current = ref.current;
    setOpen(next);
  }

  return { ref, open, onOpenChange };
}

function FilePanel({ children }: { children: ReactNode }) {
  return (
    <Collapsible.Panel
      className="collapse-panel"
      render={(props, { open }) => <div {...props} inert={!open} />}
    >
      {children}
    </Collapsible.Panel>
  );
}

function GitSetup({ command }: { command: string }) {
  const setup = useFileDisclosure();

  return (
    <Collapsible.Root {...setup}>
      <Collapsible.Trigger className="turn-files-setup">
        Set up Git <Chevron size={9} />
      </Collapsible.Trigger>
      <FilePanel>
        <div className="turn-files-command">
          <CopyableCode text={command} copyLabel="Copy Git setup command" />
        </div>
      </FilePanel>
    </Collapsible.Root>
  );
}

type FileRowsProps = {
  files: TurnChanges["files"];
  widths: number[];
  more?: boolean;
};

function FileRows({ files, widths, more }: FileRowsProps) {
  const rows = more
    ? files.slice(VISIBLE_FILES)
    : files.slice(0, VISIBLE_FILES);

  return rows.map((file) => (
    <TurnFileRow key={file.path} file={file} widths={widths} />
  ));
}

/** File facts arrive with the message. Opening a row is the only workspace read. */
export function TurnFiles({ changes }: TurnFilesProps) {
  const { files } = changes;
  const list = useFileDisclosure(true);
  const more = useFileDisclosure();
  const { removed, command } = useContext(TurnFilesContext);
  const widths = useMemo(() => countWidths(files), [files]);
  const unavailable = removed && files.length > 0;
  const multiple = files.length > 1;
  const limit = more.open ? files.length : VISIBLE_FILES;

  // Expanding moves the trigger past the new rows. Tab should reach them first.
  useLayoutEffect(() => {
    const root = more.ref.current;

    if (!more.open || !root?.querySelector(".turn-files-more:focus-visible")) {
      return;
    }

    root
      .querySelector<HTMLElement>(":scope .collapse-panel .turn-file-row")
      ?.focus({ preventScroll: true });
  }, [more.open, more.ref]);

  const note = recordingNote(changes, multiple && !list.open ? 0 : limit);

  const notes = (
    <Presence show={Boolean(note || unavailable)}>
      <div className="turn-files-note">
        {note && (
          <MotionContent as="div" changeKey={note}>
            {note}
          </MotionContent>
        )}
        {changes.no_git && command && <GitSetup command={command} />}
        {unavailable && (
          <div>Files can’t be opened because the worktree was removed.</div>
        )}
      </div>
    </Presence>
  );

  if (!files.length) return notes;

  const rows = <FileRows files={files} widths={widths} />;

  if (!multiple) {
    return (
      <div className="turn-files turn-files-single">
        {rows}
        {notes}
      </div>
    );
  }

  const label = more.open ? "Show less" : moreFiles(files.length);

  return (
    <Collapsible.Root className="turn-files" {...list}>
      <Collapsible.Trigger className="turn-files-header">
        <Icon name="diff" size={14} />
        <span>{fileCount(changes)}</span>
        <Counts counts={changes} />
        <Chevron size={10} />
      </Collapsible.Trigger>
      <FilePanel>
        <Collapsible.Root {...more}>
          <div className="turn-files-list">
            {rows}
            <FilePanel>
              <FileRows files={files} widths={widths} more />
            </FilePanel>
          </div>
          {files.length > VISIBLE_FILES && (
            <Collapsible.Trigger className="turn-files-more">
              <MotionContent changeKey={label}>{label}</MotionContent>
              <Chevron size={9} />
            </Collapsible.Trigger>
          )}
        </Collapsible.Root>
      </FilePanel>
      {notes}
    </Collapsible.Root>
  );
}
