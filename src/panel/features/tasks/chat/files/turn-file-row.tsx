import { useContext } from "react";

import type { TurnFile } from "../../../../../core/shared/changes/turn-changes.ts";
import { Icon } from "../../../../shared/components/icons/icons.tsx";
import { TooltipWrapper } from "../../../../shared/components/tooltip.tsx";
import { useSingleFlight } from "../../../../shared/utils/use-single-flight.ts";
import { FileLinkContext } from "../../../file-preview/markdown/file-link-context.ts";
import { countColumns, fileParts, type CountsProps } from "./file-summary.ts";

export function Counts(props: CountsProps) {
  return (
    <span className="turn-file-counts">
      {countColumns(props).map(({ label, width, kind }) => (
        <span
          key={kind}
          className={`turn-file-${kind}`}
          style={width ? { width: `${width}ch` } : undefined}
        >
          {label}
        </span>
      ))}
    </span>
  );
}

function shortFolder(folder: string) {
  const path = folder.slice(0, -1);
  const parts = path.split("/");

  return parts.length > 2 ? `…/${parts.at(-1)}` : path;
}

type TurnFileRowProps = {
  file: TurnFile;
  widths: number[];
};

export function TurnFileRow({ file, widths }: TurnFileRowProps) {
  const openFile = useContext(FileLinkContext);
  const { path, status, source, incomplete } = file;
  const { name, folder } = fileParts(path);
  const directory = shortFolder(folder);
  const command = source === "command";
  const deleted = status === "deleted";
  const [opening, run] = useSingleFlight();
  const canOpen = openFile && !deleted;

  const edit = command ? `${status} by command` : status;
  const info = incomplete ? `${edit} · Not recorded` : edit;

  const content = (
    <>
      <span className="turn-file-icon">
        <Icon name={command ? "terminal" : "file-code"} size={14} />
        {status === "added" && (
          <Icon name="plus" size={10} className="turn-file-add" />
        )}
        {deleted && (
          <Icon name="minus" size={10} className="turn-file-delete" />
        )}
      </span>
      {canOpen && (
        <span className="visually-hidden">
          Open {path} in Codex · {edit}
        </span>
      )}
      <span className="turn-file-path" aria-hidden={Boolean(canOpen)}>
        <bdi className="text-ellipsis">{deleted ? <s>{name}</s> : name}</bdi>
        {directory && (
          <bdi className="turn-file-folder text-ellipsis">{directory}</bdi>
        )}
      </span>
      {canOpen && (
        <Icon name="arrow-up-right" className="turn-file-open" size={8} />
      )}
      {incomplete ? (
        <span className="turn-file-gap">Not recorded</span>
      ) : (
        <Counts counts={file} widths={widths} />
      )}
    </>
  );

  return (
    <TooltipWrapper
      disableHoverablePopup
      label={`${path} · ${info}`}
      triggerLabel={canOpen ? null : undefined}
    >
      {canOpen ? (
        <button
          className="turn-file-row"
          type="button"
          aria-busy={opening || undefined}
          onClick={() => run(() => openFile(path))}
        >
          {content}
        </button>
      ) : (
        <div className="turn-file-row" role="group" tabIndex={0}>
          {content}
        </div>
      )}
    </TooltipWrapper>
  );
}
