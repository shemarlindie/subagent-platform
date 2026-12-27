import { memo, useMemo } from "react";

import { CodeView } from "./code/code-view.tsx";
import { DiffView } from "./diff/diff-view.tsx";
import {
  delimiterOf,
  fileSource,
  imageSource,
  type FileView,
  type PreviewFile,
} from "./file-format.ts";
import { MarkdownView } from "./markdown/markdown-view.tsx";
import { parseDelimited } from "./table/delimited-format.ts";
import { TableView } from "./table/table-view.tsx";

type FileViewerProps = {
  file: PreviewFile;
  view: FileView;
};

// Skip rebuilding a large view tree during urgent tab switches.
export const FileViewer = memo(function FileViewer({
  file,
  view,
}: FileViewerProps) {
  const rows = useMemo(
    () =>
      view === "table" ? parseDelimited(file.content, delimiterOf(file)) : [],
    [file, view],
  );

  const source = useMemo(
    () => (view === "source" ? fileSource(file) : undefined),
    [file, view],
  );

  switch (view) {
    case "preview":
      return <MarkdownView content={file.content} />;
    case "diff":
      return <DiffView content={file.content} />;
    case "table":
      return <TableView rows={rows} />;
    case "image":
      return (
        <div className="image-view">
          <img src={imageSource(file)} alt={file.path} />
        </div>
      );
    case "source":
      return source ? <CodeView {...source} /> : null;
  }
});
