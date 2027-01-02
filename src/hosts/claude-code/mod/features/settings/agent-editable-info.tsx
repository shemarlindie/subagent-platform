import {
  ADDITIONAL_TOOLS,
  agentEditableSubject,
} from "../../../../../panel/features/settings/agent-editable.ts";
import {
  fieldName,
  type SettingSection,
} from "../../../../../panel/features/settings/settings-layout.ts";
import { Button } from "../../ui/elements.ts";
import { Icon } from "../../ui/icon.tsx";
import { Tooltip } from "../../ui/tooltip.tsx";
import { drawsButtonCards, view } from "../../ui/view.ts";
import { OPEN, type SettingsForm } from "./settings-form.ts";

type AgentEditableInfoProps = {
  id: string;
  /** The section it describes. Without one, it describes a single setting. */
  section?: SettingSection;
  form: SettingsForm;
};

/**
 * Says agents can change a section or setting, or how to let them. Tooltips
 * can't hold a link, so pressing it opens the setting that lets them.
 */
export function AgentEditableInfo({
  id,
  section,
  form,
}: AgentEditableInfoProps) {
  const { local } = view();
  const enabled = form.form[fieldName(ADDITIONAL_TOOLS)] === "true";
  const subject = agentEditableSubject(section);

  let label = enabled
    ? `Your agents can change ${subject} when you ask`
    : `Let your agents change ${subject}`;

  // The label replaces the icon here, beside the title it must leave room for.
  if (!drawsButtonCards()) {
    label = enabled
      ? `Agents can change ${subject}`
      : `Agents can't change ${subject}`;
  }

  return (
    <Tooltip id={id} text={label} align="start">
      <Button
        id={id}
        label={label}
        plain
        onPress={() => local.navigate(OPEN, "approvals")}
      >
        <Icon
          name={enabled ? "sparkles" : "sparkles-off"}
          tone={enabled ? "suggestion" : undefined}
          dim={!enabled}
        />
      </Button>
    </Tooltip>
  );
}
