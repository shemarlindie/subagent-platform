import {
  useDeferredValue,
  useMemo,
  useRef,
  useState,
  type SyntheticEvent,
} from "react";

import { useAnimatedHeight } from "../../../shared/components/motion/use-animated-height.ts";
import { pathLanguage } from "../file-format.ts";
import { highlightLine } from "../highlight.ts";
import { lineNumberStyle, PreviewRows } from "../preview-rows.tsx";
import { Progress } from "../progress.tsx";
import {
  diffPath,
  diffRows,
  type DiffRow,
  type ParsedDiffFile,
} from "./diff-format.ts";
import { DiffStat } from "./diff-stat.tsx";

const DIFF_SIGNS: Record<"add" | "del" | "normal", string> = {
  add: "+",
  del: "−",
  normal: " ",
};

type DiffFileProps = {
  file: ParsedDiffFile;
  initiallyOpen: boolean;
};

export function DiffFile({ file, initiallyOpen }: DiffFileProps) {
  const [open, setOpen] = useState(initiallyOpen);
  const deferredOpen = useDeferredValue(open);
  const path = diffPath(file);
  const body = useRef<HTMLDivElement>(null);

  useAnimatedHeight(body, open && deferredOpen);

  const renamed =
    file.from && file.to && file.from !== file.to && !file.new && !file.deleted;

  function handleToggle(event: SyntheticEvent<HTMLDetailsElement>) {
    const details = event.currentTarget;

    setOpen(details.open);

    // Collapsing from a header stuck at the top would leave the file above
    // the view; bring it back.
    if (!details.open) details.scrollIntoView({ block: "nearest" });
  }

  return (
    <details className="diff-file" open={open} onToggle={handleToggle}>
      <summary className="diff-heading">
        <span className="diff-path text-ellipsis">
          {renamed ? `${file.from} → ${file.to}` : path}
        </span>
        {file.new && <span className="diff-tag">new</span>}
        {file.deleted && <span className="diff-tag">deleted</span>}
        <DiffStat additions={file.additions} deletions={file.deletions} />
      </summary>
      {open && (
        <div ref={body}>
          {deferredOpen ? (
            <DiffRows file={file} language={pathLanguage(path)} />
          ) : (
            <Progress label={`Rendering ${path}`} className="diff-progress" />
          )}
        </div>
      )}
    </details>
  );
}

type DiffRowsProps = {
  file: ParsedDiffFile;
  language?: string;
};

/** A file's rows in blocks; only blocks near the visible area mount. */
function DiffRows({ file, language }: DiffRowsProps) {
  const rows = useMemo(() => diffRows(file), [file]);

  const last = file.chunks.at(-1);

  const lastLine = last
    ? Math.max(last.oldStart + last.oldLines, last.newStart + last.newLines) - 1
    : 0;

  return (
    <div className="diff-table hljs" style={lineNumberStyle(lastLine)}>
      {rows.length === 0 && (
        <p className="help diff-empty">No content changes</p>
      )}
      <PreviewRows rows={rows}>
        {(row, index) => renderDiffRow(row, index, language)}
      </PreviewRows>
    </div>
  );
}

/** A hunk header, a note, or a line of code, keyed by its position in the file. */
function renderDiffRow(row: DiffRow, index: number, language?: string) {
  if (row.kind === "hunk") {
    return (
      <div className="diff-hunk" key={index}>
        {row.content}
      </div>
    );
  }

  if (row.kind === "note") {
    return (
      <div className="diff-note" key={index}>
        {row.content}
      </div>
    );
  }

  return (
    <div className={`diff-row ${row.type}`} key={index}>
      <span className="line-number" aria-hidden>
        {row.oldLine ?? ""}
      </span>
      <span className="line-number" aria-hidden>
        {row.newLine ?? ""}
      </span>
      <span className="diff-sign" aria-hidden>
        {DIFF_SIGNS[row.type]}
      </span>
      <code
        dangerouslySetInnerHTML={{
          __html: highlightLine(row.text, language) || " ",
        }}
      />
    </div>
  );
}
