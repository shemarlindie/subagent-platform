import { Menu } from "@base-ui/react/menu";

import { useController } from "../../../app/state/controller-context.tsx";
import { buttonClass } from "../../../shared/components/button/button.tsx";
import { Icon } from "../../../shared/components/icons/icons.tsx";
import { MenuPopup } from "../../../shared/components/menu-popup.tsx";
import { ProjectArchiveItems } from "../archive/project-archive-items.tsx";

type ProjectGroupMenuProps = {
  project: string;
  name: string;
  canShowOnly: boolean;
};

/** A project group's header menu: narrow the list to the project, or archive its tasks. */
export function ProjectGroupMenu({
  project,
  name,
  canShowOnly,
}: ProjectGroupMenuProps) {
  const controller = useController();

  return (
    <Menu.Root>
      <Menu.Trigger
        className={buttonClass("ghost", {
          className: "task-group-menu",
        })}
        aria-label={`Actions for ${name}`}
      >
        <Icon name="more-horizontal" size={12} />
      </Menu.Trigger>
      <MenuPopup sideOffset={2}>
        {canShowOnly && (
          <>
            <Menu.Item
              data-action="show-project"
              onClick={() =>
                controller.run(() => controller.showProject(project))
              }
            >
              Show only this project
            </Menu.Item>
            <Menu.Separator />
          </>
        )}
        <ProjectArchiveItems project={project} />
      </MenuPopup>
    </Menu.Root>
  );
}
