import { useContext, type ReactNode } from "react";

import { Icon } from "../../../../shared/components/icons/icons.tsx";
import { MiddleEllipsis } from "../../../../shared/components/middle-ellipsis.tsx";
import { TooltipWrapper } from "../../../../shared/components/tooltip.tsx";
import { useSingleFlight } from "../../../../shared/utils/use-single-flight.ts";
import { FileLinkContext } from "../../../file-preview/markdown/file-link-context.ts";
import type { FileLine, FileRow } from "./file-summary.ts";

type FileColumnsProps = {
  line: FileLine;
  children: ReactNode;
};

export function FileColumns({ line, children }: FileColumnsProps) {
  const { counts, folder } = line;

  return (
    <>
      <span className="turn-file-path" aria-hidden="true">
        {children}
        {folder && (
          <bdi className="turn-file-folder">
            <MiddleEllipsis text={folder} />
          </bdi>
        )}
      </span>
      {typeof counts === "string" ? (
        <span className="turn-file-gap">{counts}</span>
      ) : (
        <span className="turn-file-counts">
          {counts.map(({ label, width, kind }) => (
            <span
              key={kind}
              className={`turn-file-${kind}`}
              style={{ width: `${width}ch` }}
            >
              {label}
            </span>
          ))}
        </span>
      )}
    </>
  );
}

export function TurnFileRow(row: FileRow) {
  const { path, title, status, icon, label, description, counts } = row;
  const openFile = useContext(FileLinkContext);
  const deleted = status === "deleted";
  const [opening, run] = useSingleFlight();
  const canOpen = openFile && !deleted;
  const name = <MiddleEllipsis text={title} />;

  const info =
    typeof counts === "string" ? `${description} · ${counts}` : description;

  const content = (
    <>
      <TooltipWrapper label={label} disableHoverablePopup>
        <span className="turn-file-icon" aria-hidden="true">
          <Icon name={icon} size={14} />
          {status === "added" && (
            <Icon name="plus" size={10} className="turn-file-add" />
          )}
          {deleted && (
            <Icon name="minus" size={10} className="turn-file-delete" />
          )}
        </span>
      </TooltipWrapper>
      {canOpen && (
        <span className="visually-hidden">
          Open {path} in Codex · {description}
        </span>
      )}
      <FileColumns line={row}>
        <bdi>{deleted ? <s>{name}</s> : name}</bdi>
      </FileColumns>
      {canOpen && (
        <Icon name="arrow-up-right" className="turn-file-open" size={8} />
      )}
    </>
  );

  return (
    <TooltipWrapper
      disableHoverablePopup
      label={path}
      triggerLabel={canOpen ? null : `${path} · ${info}`}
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
