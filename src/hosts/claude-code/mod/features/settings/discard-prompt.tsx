import { Action } from "../../ui/action.tsx";
import { Actions } from "../../ui/actions.tsx";
import { Notice } from "../../ui/notice.tsx";

interface DiscardPromptProps {
  discard: () => void;
  keepEditing: () => void;
}

export function DiscardPrompt({ discard, keepEditing }: DiscardPromptProps) {
  return (
    <Notice tone="warning" heading="Discard unsaved changes?">
      <Actions>
        <Action id="settings-discard" label="Discard" onPress={discard} />
        <Action
          id="settings-keep"
          label="Keep editing"
          primary
          onPress={keepEditing}
        />
      </Actions>
    </Notice>
  );
}
