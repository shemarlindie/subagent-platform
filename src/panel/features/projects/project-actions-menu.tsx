import { Menu } from "@base-ui/react/menu";

import { useController } from "../../app/state/controller-context.tsx";
import { buttonClass } from "../../shared/components/button/button.tsx";
import { Icon } from "../../shared/components/icons/icons.tsx";
import { MenuPopup } from "../../shared/components/menu-popup.tsx";
import { approvalTitle, folderTrustTitle } from "./approval-settings.ts";
import { useProjectSettingsDialog } from "./project-settings-dialog.tsx";
import { canManageFolderTrust, projectDisplayName } from "./selectors.ts";
import type { Project } from "./types.ts";

interface ProjectActionsMenuProps {
  project: Project;
  hasCodex: boolean;
  hasClaude: boolean;
  disabled: boolean;
}

export function ProjectActionsMenu({
  project,
  hasCodex,
  hasClaude,
  disabled,
}: ProjectActionsMenuProps) {
  const controller = useController();
  const { repository } = project;
  const { trigger, open, dialog } = useProjectSettingsDialog(repository);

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
          {hasCodex && canManageFolderTrust(project) && (
            <Menu.Item onClick={() => open("codex")}>
              {folderTrustTitle}…
            </Menu.Item>
          )}
          {hasClaude && project.kind === "repository" && (
            <Menu.Item onClick={() => open("claude")}>
              {approvalTitle}…
            </Menu.Item>
          )}
          <Menu.Item onClick={() => controller.projects.remove(project)}>
            Remove project
          </Menu.Item>
        </MenuPopup>
      </Menu.Root>
      {dialog}
    </>
  );
}
