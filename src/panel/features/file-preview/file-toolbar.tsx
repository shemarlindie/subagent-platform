import type { ReactNode } from "react";

import { formatBytes } from "../../shared/utils/format.ts";
import {
  fileBadge,
  fileName,
  formatName,
  type FileFormat,
} from "./file-format.ts";

type FileToolbarProps = {
  path: string;
  format: FileFormat;
  bytes?: number;
  /** The view switcher, actions and progress after the file's name. */
  children?: ReactNode;
};

/** A file's badge, name, format and size, above its viewer. */
export function FileToolbar({
  path,
  format,
  bytes,
  children,
}: FileToolbarProps) {
  return (
    <div className="file-preview-toolbar">
      <span className="file-badge" data-format={format} aria-hidden>
        {fileBadge(path)}
      </span>
      <span className="file-meta">
        <span className="file-name text-ellipsis">{fileName(path)}</span>
        <span>{formatName(format)}</span>
        {bytes !== undefined && <span>{formatBytes(bytes)}</span>}
      </span>
      {children}
    </div>
  );
}
