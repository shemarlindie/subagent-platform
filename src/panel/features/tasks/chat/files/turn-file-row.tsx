import { useContext } from "react";

import { Icon } from "../../../../shared/components/icons/icons.tsx";
import { TooltipWrapper } from "../../../../shared/components/tooltip.tsx";
import { useSingleFlight } from "../../../../shared/utils/use-single-flight.ts";
import { FileLinkContext } from "../../../file-preview/markdown/file-link-context.ts";
import type { CountsProps, FileRow } from "./file-summary.ts";

export function Counts({ counts }: CountsProps) {
  if (typeof counts === "string") {
    return <span className="turn-file-gap">{counts}</span>;
  }

  return (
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
  );
}

export function TurnFileRow({
  path,
  status,
  name,
  folder,
  icon,
  label,
  description,
  counts,
}: FileRow) {
  const openFile = useContext(FileLinkContext);
  const deleted = status === "deleted";
  const [opening, run] = useSingleFlight();
  const canOpen = openFile && !deleted;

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
      <span className="turn-file-path" aria-hidden={Boolean(canOpen)}>
        <bdi className="text-ellipsis">{deleted ? <s>{name}</s> : name}</bdi>
        {folder && (
          <bdi className="turn-file-folder text-ellipsis">{folder}</bdi>
        )}
      </span>
      <Counts counts={counts} />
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
