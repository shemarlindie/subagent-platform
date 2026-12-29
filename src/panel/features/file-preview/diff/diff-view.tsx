import { DiffFile } from "./diff-file.tsx";
import type { ParsedDiffFile } from "./diff-format.ts";

type DiffViewProps = {
  files: ParsedDiffFile[];
};

export function DiffView({ files }: DiffViewProps) {
  return (
    <div className="diff-view">
      {files.map((file, index) => (
        // Large diffs open collapsed so the file list is scannable.
        <DiffFile key={index} file={file} initiallyOpen={files.length <= 8} />
      ))}
    </div>
  );
}
