import { Button } from "../../shared/components/button/button.tsx";
import type { ProjectSetting } from "../projects/approval-settings.ts";
import { useProjectSettingsDialog } from "../projects/project-settings-dialog.tsx";
import { SettingsSearchHighlight } from "./search/settings-search-highlight.tsx";

interface ProjectSettingProps {
  setting: ProjectSetting;
  label: string;
}

export function ProjectSettingRow({ setting, label }: ProjectSettingProps) {
  const { trigger, open, dialog } = useProjectSettingsDialog();

  return (
    <div className="setting-row setting-row-inline">
      <div className="setting-text">
        <span className="setting-label">
          <SettingsSearchHighlight text={label} />
        </span>
        <p className="help">
          <SettingsSearchHighlight text={setting.help} />
        </p>
      </div>
      <Button
        ref={trigger}
        aria-haspopup="dialog"
        aria-label={"Manage " + setting.label}
        onClick={() => open(setting.provider)}
      >
        Manage
      </Button>
      {dialog}
    </div>
  );
}
