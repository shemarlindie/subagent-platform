import { SpeedSwitch, type SpeedSwitchProps } from "./speed-switch.tsx";

type SpeedRowProps = SpeedSwitchProps & {
  /** Names the speed and when it applies, such as "Fast next turn". */
  status: string;
};

/** A task's speed under a menu's list or facts: its name, then the switch. */
export const SpeedRow = ({ status, ...props }: SpeedRowProps) => (
  <div className="speed-row">
    <span className="speed-row-title">Speed</span>
    <span className="speed-row-status" aria-live="polite">
      {status}
    </span>
    <SpeedSwitch {...props} />
  </div>
);
