import { PageLinks } from "../../layout/page.tsx";
import { Action } from "../../ui/action.tsx";
import { copyIcon, copyLabel, copyPress } from "../../ui/copied.ts";
import { Link } from "../../ui/elements.ts";
import { isTerminal } from "../../ui/view.ts";
import { fileUrl, hostPath } from "./worker-markdown.tsx";

type FileActionsProps = {
  path: string;
  /** Only verified paths can open. A citation is just a path. */
  openable?: boolean;
};

/** Copies a file's path, and opens a verified file in the terminal. */
export function FileActions({ path, openable = false }: FileActionsProps) {
  const href = openable && isTerminal() && fileUrl(path);
  const id = `file:${path}`;

  return (
    <PageLinks>
      {href && href.length <= 2048 && <Link href={href} label="Open" />}
      <Action
        id={openable ? "copy-path" : "copy-reference"}
        icon={copyIcon(id)}
        label={copyLabel(id, "Copy path")}
        quiet
        onPress={copyPress(id, hostPath(path))}
      />
    </PageLinks>
  );
}
