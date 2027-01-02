import { Popover } from "@base-ui/react/popover";

import { additionalToolsTitle } from "../../../core/shared/settings/settings-schema.ts";
import { Button } from "../../shared/components/button/button.tsx";
import { Icon } from "../../shared/components/icons/icons.tsx";
import { Infotip } from "../../shared/components/infotip.tsx";
import { ADDITIONAL_TOOLS, agentEditableSubject } from "./agent-editable.ts";
import {
  fieldName,
  type SettingSection,
  type Values,
} from "./settings-layout.ts";

interface AgentEditableInfoProps {
  /** The section it describes. Without one, it describes a single setting. */
  section?: SettingSection;
  form: Values;
  /** Opens a setting by its path. */
  show: (setting: string) => void;
}

/** Says agents can change a section or setting, or how to let them. */
export function AgentEditableInfo({
  section,
  form,
  show,
}: AgentEditableInfoProps) {
  const saved = form[fieldName(ADDITIONAL_TOOLS)];
  // Settings are still loading.
  if (saved === undefined) return null;

  const enabled = saved === "true";
  const subject = agentEditableSubject(section);

  const note = enabled
    ? `Your agents can change ${subject} when you ask.`
    : `To let your agents change ${subject},`;

  const link = (
    <Popover.Close
      render={<Button variant="text" underline />}
      onClick={() => show(ADDITIONAL_TOOLS)}
    >
      {additionalToolsTitle}
    </Popover.Close>
  );

  return (
    <Infotip
      triggerLabel={enabled ? note : `${note} turn on ${additionalToolsTitle}.`}
      label={
        <>
          {note}
          <br />
          {enabled ? link : <>turn on {link}.</>}
        </>
      }
    >
      <button
        type="button"
        className="text-button agent-editable"
        data-enabled={enabled || undefined}
      >
        <Icon name={enabled ? "sparkles" : "sparkles-off"} size={14} />
      </button>
    </Infotip>
  );
}
