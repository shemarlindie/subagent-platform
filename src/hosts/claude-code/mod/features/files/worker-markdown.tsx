import { toWindowsPath } from "../../../../../core/shared/filesystem/wsl-paths.ts";
import { fileName } from "../../../../../panel/features/file-preview/file-format.ts";
import { citationParts } from "../../../../../panel/features/file-preview/markdown/codex-citations.ts";
import {
  drivePath,
  linkedFilePath,
} from "../../../../../panel/features/file-preview/markdown/link-kind.ts";
import { Markdown } from "../../ui/elements.ts";
import { view } from "../../ui/view.ts";

/** Keep literal filenames out of Markdown syntax, queries and fragments. */
const markdownPath = (path: string) =>
  encodeURI(path).replace(
    /[?#()]/g,
    (char) => "%" + char.charCodeAt(0).toString(16),
  );

/** A path as the user's computer opens it, when the service runs in WSL. */
export const hostPath = (path: string) => toWindowsPath(view().state.wsl, path);

/** A file URL for surfaces that support local links. */
export const fileUrl = (servicePath: string) => {
  const path = hostPath(servicePath);
  const drive = drivePath.test(path);
  if (!drive && !path.startsWith("\\\\")) return "file://" + markdownPath(path);

  // A UNC path already includes the two slashes before its host.
  return (
    (drive ? "file:///" : "file:") + markdownPath(path.replaceAll("\\", "/"))
  );
};

const markdownLink = (label: string, href: string) =>
  `[${label.replace(/[\\[\]`*_]/g, "\\$&")}](${href})`;

/** Keep the complete destination even when a row shortens its label. */
export const fileLink = (path: string, label = fileName(path)) =>
  markdownLink(label, fileUrl(path));

/** Resolve links once. Only authored links can have a line suffix. */
function linkFiles(text: string, folder?: string) {
  const target = (path: string) => {
    if (path.startsWith("/") || drivePath.test(path)) return fileUrl(path);

    // Only turn a network path into a file URL inside the current project.
    if (path.startsWith("\\\\")) {
      return folder && path.startsWith(folder.replace(/\\$/, "") + "\\")
        ? fileUrl(path)
        : undefined;
    }

    return folder ? fileUrl(`${folder}/${path}`) : undefined;
  };

  return citationParts(text)
    .map((part) => {
      if (typeof part !== "string") {
        return markdownLink(
          fileName(part.path),
          target(part.path) ?? markdownPath(part.path),
        );
      }

      return part.replace(/\]\(([^()\s]+)\)/g, (link, href: string) => {
        const path = linkedFilePath(href);
        const url = path && target(path);

        return url ? `](${url})` : link;
      });
    })
    .join("");
}

type WorkerMarkdownProps = {
  text: string;
  /** Where the text's relative file links start. */
  folder?: string;
};

/** Resolves relative file references in worker Markdown. */
export const WorkerMarkdown = ({ text, folder }: WorkerMarkdownProps) => (
  <Markdown text={linkFiles(text, folder)} />
);
