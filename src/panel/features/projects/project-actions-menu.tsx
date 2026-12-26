import { Menu } from "@base-ui/react/menu";
import { useRef, useState } from "react";

import { useController } from "../../app/state/controller-context.tsx";
import { buttonClass } from "../../shared/components/button/button.tsx";
import { Icon } from "../../shared/components/icons/icons.tsx";
import { MenuPopup } from "../../shared/components/menu-popup.tsx";
import { FolderTrustDialog } from "./folder-trust-dialog.tsx";
import { projectDisplayName } from "./selectors.ts";
import type { Project } from "./types.ts";

interface ProjectActionsMenuProps {
  project: Project;
  hasCodex: boolean;
  disabled: boolean;
}

export function ProjectActionsMenu({
  project,
  hasCodex,
  disabled,
}: ProjectActionsMenuProps) {
  const controller = useController();
  const { repository } = project;
  const trigger = useRef<HTMLButtonElement>(null);
  const [open, setOpen] = useState(false);

  return (
    <>
      <Menu.Root>
        <Menu.Trigger
          id={`project-actions-${encodeURIComponent(repository)}`}
          ref={trigger}
          disabled={disabled}
          className={buttonClass("ghost", { className: "toolbar-icon-button" })}
          aria-label={`Actions for ${projectDisplayName(project)}`}
        >
          <Icon name="more-horizontal" size={16} />
        </Menu.Trigger>
        <MenuPopup sideOffset={2}>
          {hasCodex && project.kind === "repository" && (
            <Menu.Item onClick={() => setOpen(true)}>
              Codex folder trust…
            </Menu.Item>
          )}
          <Menu.Item onClick={() => controller.projects.remove(project)}>
            Remove project
          </Menu.Item>
        </MenuPopup>
      </Menu.Root>
      {open && (
        <FolderTrustDialog
          repository={repository}
          onClose={() => setOpen(false)}
          restoreFocus={() => trigger.current}
        />
      )}
    </>
  );
}
