import type { TurnFile } from "../../../../../core/shared/changes/turn-changes.ts";
import { Icon } from "../../../../shared/components/icons/icons.tsx";
import { TooltipWrapper } from "../../../../shared/components/tooltip.tsx";
import { useSingleFlight } from "../../../../shared/utils/use-single-flight.ts";
import type { OpenFileLink } from "../../../file-preview/markdown/file-link-context.ts";
import { fileParts } from "./file-summary.ts";

type LineCounts = Pick<TurnFile, "additions" | "deletions">;

export function Counts({ additions, deletions }: LineCounts) {
  return (
    <span className="turn-file-counts">
      {additions ? <span className="turn-file-add">+{additions}</span> : null}
      {deletions ? (
        <span className="turn-file-delete">−{deletions}</span>
      ) : null}
    </span>
  );
}

type TurnFileRowProps = { file: TurnFile; openFile?: OpenFileLink };

export function TurnFileRow({ file, openFile }: TurnFileRowProps) {
  const { path, status, source, incomplete } = file;
  const { name, directory } = fileParts(path);
  const command = source === "command";
  const [opening, run] = useSingleFlight();
  const canOpen = openFile && status !== "deleted";

  const info = [status, command && "by command", incomplete && "Not recorded"]
    .filter(Boolean)
    .join(" · ");

  const content = (
    <>
      <span className="turn-file-icon">
        <Icon name={command ? "terminal" : "file-code"} size={14} />
        {status === "added" && (
          <Icon name="plus" size={10} className="turn-file-add" />
        )}
        {status === "deleted" && (
          <Icon name="minus" size={10} className="turn-file-delete" />
        )}
      </span>
      {canOpen && (
        <span className="visually-hidden">
          Open {path} in Codex · {info}
        </span>
      )}
      <span className="turn-file-path" aria-hidden={Boolean(canOpen)}>
        <bdi className="text-ellipsis">{name}</bdi>
        {directory && (
          <bdi className="turn-file-folder text-ellipsis">{directory}</bdi>
        )}
      </span>
      {canOpen && (
        <Icon name="arrow-up-right" className="turn-file-open" size={12} />
      )}
      {incomplete ? (
        <span className="turn-file-gap">Not recorded</span>
      ) : (
        <Counts {...file} />
      )}
    </>
  );

  return (
    <TooltipWrapper
      label={`${path} · ${info}`}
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
