import type { ApprovalView } from "../../../core/shared/projects/project-approval.ts";
import { FormSwitch } from "../../shared/forms/form-switch.tsx";
import {
  serverHelp,
  serverSetting,
  serverStatus,
} from "./approval-settings.ts";

interface CheckoutProps {
  approval: ApprovalView;
  name: string;
  switchId: string;
  changed: boolean;
  disabled: boolean;
  toggle: () => void;
}

export function ApprovalCheckout({
  approval,
  name,
  switchId,
  changed,
  disabled,
  toggle,
}: CheckoutProps) {
  const checked = changed ? !approval.servers : approval.servers;

  const pending = checked
    ? "Unsaved · Allow servers"
    : "Unsaved · Platform only";

  return (
    <>
      <div className="managed-project-info">
        <strong className="managed-project-heading">{name}</strong>
        <code className="managed-project-path muted">
          {approval.repository}
        </code>
        <span className="form-note" id={switchId + "-status"}>
          {changed ? pending : serverStatus(approval)}
        </span>
      </div>
      <div className="setting-row setting-row-inline">
        <div className="setting-text">
          <strong className="setting-label">{serverSetting}</strong>
          <p className="help">{serverHelp(approval.paused)}</p>
        </div>
        <FormSwitch
          id={switchId}
          ariaLabel={serverSetting}
          checked={checked}
          disabled={disabled || !!approval.paused}
          onCheckedChange={toggle}
          describedBy={switchId + "-status"}
        />
      </div>
    </>
  );
}
