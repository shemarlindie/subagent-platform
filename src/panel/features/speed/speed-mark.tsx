import { STANDARD_SPEED } from "../../../core/shared/providers/speed.ts";
import { SpeedIcon } from "./speed-icon.tsx";

type SpeedMarkProps = {
  speed: { id: string; paused?: boolean; next?: boolean };
};

/**
 * The bolt beside a model's name, shown only for a faster speed. It stays a
 * faint outline while that speed is paused or waits for the next turn.
 */
export function SpeedMark({ speed: { id, paused, next } }: SpeedMarkProps) {
  if (id === STANDARD_SPEED) return null;
  const inactive = paused || next;

  return (
    <span className="speed-mark" data-inactive={inactive || undefined}>
      <SpeedIcon speed={inactive ? STANDARD_SPEED : id} size={10} />
    </span>
  );
}
