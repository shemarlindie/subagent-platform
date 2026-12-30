import { Box, Button, Text, type PressProps } from "./elements.ts";
import { Icon, type IconName } from "./icon.tsx";
import { STATUS_COLORS } from "./status-colors.ts";
import { isTerminal, view } from "./view.ts";

export type ActionProps = PressProps & {
  primary?: boolean;
  /** Mutes the label or icon on a plain button. */
  quiet?: boolean;
  /** A picture before a quiet action's label. */
  icon?: IconName;
  iconSize?: number;
};

export function Action({
  primary,
  quiet,
  icon,
  iconSize,
  ...button
}: ActionProps) {
  const { label, disabled } = button;

  return (
    <Button
      {...button}
      {...(primary && !disabled ? { variant: "primary" } : {})}
      {...(quiet ? { plain: true } : {})}
      {...(quiet || disabled ? { dimColor: true } : {})}
    >
      {(icon || (quiet && view().surface === "desktop")) && (
        <Box alignItems="center" columnGap={1} paddingX="xs" paddingY={0.4}>
          {icon && <Icon name={icon} size={iconSize} dim />}
          <Text dimColor>{label}</Text>
        </Box>
      )}
    </Button>
  );
}

export const BackAction = (props: PressProps) => (
  <Action {...props} icon="back" iconSize={11} quiet />
);

/**
 * The app's hover shape, a little stronger so it stands out beside a hovered
 * button. The gray suits both themes. The border gives the fill round corners,
 * and the padding makes up for its width.
 */
const SELECTED = {
  backgroundColor: "rgba(149, 149, 149, 0.26)",
  borderStyle: "round",
  borderColor: "rgba(0, 0, 0, 0)",
  paddingX: 0.595,
  paddingY: 0.5,
};

type IconActionProps = PressProps & {
  quiet?: boolean;
  iconSize?: number;
  icon: IconName;
  /** A few characters after the picture, such as a count. */
  text?: string;
  /** Fills a button whose controls are showing. Graphical surfaces only. */
  selected?: boolean;
  /** Draws it in amber, for something waiting on the user. */
  warning?: boolean;
};

/**
 * A button that shows a picture, and maybe a count. Its label names it for
 * assistive tools.
 */
export function IconAction({
  icon,
  iconSize,
  quiet,
  text,
  selected,
  warning,
  ...button
}: IconActionProps) {
  const { disabled } = button;
  const warningColor = isTerminal() ? "warning" : STATUS_COLORS.warning;

  return (
    <Button {...button} plain>
      <Box
        paddingX="xs"
        paddingY="xs"
        columnGap={0.5}
        alignItems="center"
        {...(selected && !isTerminal() ? SELECTED : {})}
      >
        <Icon
          name={icon}
          size={iconSize}
          dim={quiet || disabled}
          tone={warning ? "warning" : undefined}
        />
        {text && (
          <Text
            tabular
            dimColor={Boolean(disabled)}
            color={warning ? warningColor : undefined}
          >
            {text}
          </Text>
        )}
      </Box>
    </Button>
  );
}
