import { Menu } from "@base-ui/react/menu";

import {
  useController,
  useSnapshot,
} from "../../app/state/controller-context.tsx";
import { buttonClass } from "../../shared/components/button/button.tsx";
import { Icon } from "../../shared/components/icons/icons.tsx";
import { MenuPopup } from "../../shared/components/menu-popup.tsx";
import { TooltipWrapper } from "../../shared/components/tooltip.tsx";

export function FilePreviewOptions() {
  const controller = useController();

  const wrapLines = useSnapshot(
    (state) => state.panelSettings.attachment_wrap_lines,
  );

  return (
    <Menu.Root>
      <TooltipWrapper label="File preview options">
        <Menu.Trigger
          className={buttonClass("ghost", {
            className: "toolbar-icon-button file-preview-options",
          })}
          aria-label="File preview options"
        >
          <Icon name="more-vertical" size={14} />
        </Menu.Trigger>
      </TooltipWrapper>
      <MenuPopup>
        <Menu.CheckboxItem
          checked={wrapLines}
          onCheckedChange={(value) =>
            void controller.panelSettings.set("attachment_wrap_lines", value)
          }
        >
          Wrap lines
          <Menu.CheckboxItemIndicator
            className="file-preview-option-check"
            keepMounted
          >
            <Icon name="check" size={14} />
          </Menu.CheckboxItemIndicator>
        </Menu.CheckboxItem>
      </MenuPopup>
    </Menu.Root>
  );
}
