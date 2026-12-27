import { ToggleGroup } from "@base-ui/react/toggle-group";
import {
  useDeferredValue,
  useEffect,
  useMemo,
  useRef,
  useState,
  type ReactNode,
} from "react";

import { useController } from "../../app/state/controller-context.tsx";
import { CopyButton } from "../../shared/components/copy-button/copy-button.tsx";
import { SegmentedOption } from "../../shared/components/segmented-option.tsx";
import { formatBytes } from "../../shared/utils/format.ts";
import { scrollChildIntoView } from "../../shared/utils/scroll-into-view.ts";
import { hasClipboardApi } from "../../shared/utils/write-clipboard.ts";
import {
  fileBytes,
  fileFormat,
  fileViews,
  isLargeSvg,
  MAX_SVG_IMAGE_BYTES,
  viewLabel,
  type FileView,
  type PreviewFile,
} from "./file-format.ts";
import { FileToolbar } from "./file-toolbar.tsx";
import { FileViewer } from "./file-viewer.tsx";
import { Progress } from "./progress.tsx";

type FilePreviewProps = {
  file: PreviewFile;
  /** Wrap source and diff lines; otherwise their viewers scroll horizontally. */
  wrapLines?: boolean;
  /** Content between the toolbar and the viewer, such as a summary. */
  before?: ReactNode;
};

/** A file with a switcher between the views its format offers. */
export function FilePreview({
  file,
  wrapLines = false,
  before,
}: FilePreviewProps) {
  const controller = useController();
  const canCopy = !controller.transport.embedded && hasClipboardApi();
  const format = fileFormat(file);

  const views = useMemo(() => fileViews(file), [file]);

  // Sizing reads the whole content, so it runs once per file, not per render.
  const size = useMemo(() => fileBytes(file), [file]);
  const largeSvg = useMemo(() => isLargeSvg(file), [file]);
  const [chosen, setView] = useState<FileView>(views[0]);
  // A new file may not offer the chosen view; it then opens in its best one.
  const view = views.includes(chosen) ? chosen : views[0];
  // The switcher follows `view` at once; the body renders `shown` in the
  // background, keeping the previous view until the new one is ready.
  const shown = useDeferredValue(view);
  const rendering = shown !== view;
  const switcherRef = useRef<HTMLDivElement>(null);

  const switcher =
    views.length > 1 ? (
      <ToggleGroup
        ref={switcherRef}
        className="view-switch"
        aria-label="View"
        value={[view]}
        onValueChange={([next]) => next && setView(next)}
      >
        {views.map((option) => (
          <SegmentedOption key={option} value={option}>
            {viewLabel(option)}
          </SegmentedOption>
        ))}
      </ToggleGroup>
    ) : null;

  // Narrow toolbars scroll the view choices; file changes can move the selection.
  useEffect(() => {
    const list = switcherRef.current;
    const selected = list?.querySelector<HTMLElement>("[data-pressed]");

    if (list && selected) scrollChildIntoView(list, selected, 2);
  }, [view, views]);

  return (
    <div className="file-preview" data-wrap-lines={wrapLines}>
      <FileToolbar path={file.path} format={format} bytes={size}>
        {switcher}
        {canCopy && format !== "image" && <CopyButton text={file.content} />}
        {rendering && <Progress label={`Showing ${viewLabel(view)}`} />}
      </FileToolbar>
      <div
        className="file-preview-body"
        data-view={shown}
        aria-busy={rendering}
      >
        {before}
        {largeSvg && (
          <p className="help file-preview-note">
            This SVG is over {formatBytes(MAX_SVG_IMAGE_BYTES)}, so it is shown
            as source only.
          </p>
        )}
        <FileViewer file={file} view={shown} />
      </div>
    </div>
  );
}
