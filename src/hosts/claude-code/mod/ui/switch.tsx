import type { RenderChildren } from "claude-code";

import { Box, Button, Text } from "./elements.ts";
import { Icon } from "./icon.tsx";
import { Labeled } from "./labeled.tsx";
import { isRoomy, isTerminal, view } from "./view.ts";

type SwitchProps = {
  id: string;
  label: string;
  help?: RenderChildren;
  checked: boolean;
  disabled?: boolean;
  onChange: (checked: boolean) => void;
  /** A control the switch turns on, beside it. */
  children?: RenderChildren;
};

export const Switch = ({
  id,
  label,
  help,
  checked,
  disabled = false,
  onChange,
  children,
}: SwitchProps) => {
  const below = !isRoomy() && children;

  return (
    <Box flexDirection="column" gap="xs">
      <Labeled label={label} help={help}>
        {!below && children}
        <Button
          id={`toggle-${id}`}
          label={label + (checked ? ", on" : ", off")}
          plain
          disabled={disabled}
          onPress={() => onChange(!checked)}
        >
          {isTerminal() || view().surface === "desktop" ? (
            <Box paddingY="xs">
              <Icon
                name={checked ? "switch-on" : "switch-off"}
                dim={disabled || !checked}
              />
            </Box>
          ) : (
            <Text dimColor={disabled}>{checked ? "On" : "Off"}</Text>
          )}
        </Button>
      </Labeled>
      {below}
    </Box>
  );
};
