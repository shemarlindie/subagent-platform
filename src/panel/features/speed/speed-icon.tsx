import { STANDARD_SPEED } from "../../../core/shared/providers/speed.ts";
import { Icon, type IconName } from "../../shared/components/icons/icons.tsx";

function iconName(speed: string): IconName {
  if (speed === STANDARD_SPEED) return "bolt";

  return speed === "ultrafast" ? "bolt-stacked" : "bolt-filled";
}

type SpeedIconProps = { speed: string; size: number };

/** An empty bolt for Standard, a filled one for a faster speed, stacked for Ultrafast. */
export const SpeedIcon = ({ speed, size }: SpeedIconProps) => (
  <Icon name={iconName(speed)} size={size} />
);
