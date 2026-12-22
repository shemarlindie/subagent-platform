import { fileURLToPath, pathToFileURL } from "node:url";

import {
  toLinuxPath,
  type WslPaths,
} from "../../../shared/filesystem/wsl-paths.ts";

/**
 * A Windows host's directory hint as a Linux `file:` URI, or undefined when the
 * distro can't reach it.
 */
export function linuxDirectoryHint(paths: WslPaths, hint: string) {
  try {
    // Only Windows rules turn `file:///C:/a` and `file://wsl.localhost/Ubuntu`
    // back into Windows paths. A hint that is already Linux has no drive.
    const linux = /^file:\/\/\/(?![a-z](:|%3a|\|))/i.test(hint)
      ? fileURLToPath(hint, { windows: false })
      : toLinuxPath(paths, fileURLToPath(hint, { windows: true }));

    return pathToFileURL(linux, { windows: false }).href;
  } catch {
    return undefined;
  }
}

type Attachment = { source?: unknown; path?: unknown; paths?: unknown };

function linuxAttachment(paths: WslPaths, attachment: Attachment) {
  // An inline attachment's path is a label that is never read.
  if (attachment.source === "file" && typeof attachment.path === "string") {
    return { ...attachment, path: toLinuxPath(paths, attachment.path) };
  }

  if (attachment.source === "diff" && Array.isArray(attachment.paths)) {
    return {
      ...attachment,
      paths: attachment.paths.map((path) =>
        typeof path === "string" ? toLinuxPath(paths, path) : path,
      ),
    };
  }

  return attachment;
}

/**
 * Tool arguments with their Windows paths converted. Paths the service sent
 * earlier are already Linux and stay as they are. The service validates and
 * authorizes the result as usual.
 */
export function linuxArguments(
  paths: WslPaths,
  args: Record<string, unknown>,
): Record<string, unknown> {
  const converted = { ...args };

  if (typeof args.repository === "string") {
    converted.repository = toLinuxPath(paths, args.repository);
  }

  if (typeof args.host_directory === "string") {
    converted.host_directory = linuxDirectoryHint(paths, args.host_directory);
  }

  if (Array.isArray(args.attachments)) {
    converted.attachments = args.attachments.map((attachment) =>
      attachment && typeof attachment === "object"
        ? linuxAttachment(paths, attachment as Attachment)
        : attachment,
    );
  }

  return converted;
}
