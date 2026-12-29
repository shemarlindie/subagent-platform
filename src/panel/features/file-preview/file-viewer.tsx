import { memo } from "react";

import { CodeView } from "./code/code-view.tsx";
import type { ParsedDiffFile } from "./diff/diff-format.ts";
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
  diff: ParsedDiffFile[];
};

// Skip rebuilding a large view tree during urgent tab switches.
export const FileViewer = memo(function FileViewer({
  file,
  view,
  diff,
}: FileViewerProps) {
  switch (view) {
    case "preview":
      return <MarkdownView content={file.content} />;
    case "diff":
      return <DiffView files={diff} />;
    case "table":
      return (
        <TableView rows={parseDelimited(file.content, delimiterOf(file))} />
      );
    case "image":
      return (
        <div className="image-view">
          <img src={imageSource(file)} alt={file.path} />
        </div>
      );
    case "source":
      return <CodeView {...fileSource(file)} />;
  }
});
