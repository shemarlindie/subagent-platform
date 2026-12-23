import type { SpeedChoice } from "../../../../../core/shared/providers/types.ts";
import { Chevron } from "../../../../shared/components/chevron.tsx";
import { LoadingSpinner } from "../../../../shared/components/loading-spinner/loading-spinner.tsx";
import { SpeedMark } from "../../../speed/speed-mark.tsx";

type ProfileSettingsToggleProps = {
  /** IDs of the controls the toggle shows and hides. */
  controls: string;
  expanded: boolean;
  /** The settings in effect, abbreviated, such as "Sonnet 5.5 · M · Ask". */
  summary: string;
  /** The same settings in full, for the label and tooltip. */
  description: string;
  /** The speed in effect when it's faster than Standard, which a bolt marks. */
  speed: SpeedChoice | undefined;
  loading: boolean;
  onToggle: () => void;
};

/**
 * Collapsed, previews the model, reasoning and permission the profile sets
 * and opens them for editing. Expanded, it shrinks to a caret that closes them.
 */
export function ProfileSettingsToggle({
  controls,
  expanded,
  summary,
  description,
  speed,
  loading,
  onToggle,
}: ProfileSettingsToggleProps) {
  return (
    <button
      type="button"
      className="profile-settings-toggle"
      aria-expanded={expanded}
      aria-controls={expanded ? controls : undefined}
      aria-label={expanded ? "Hide profile settings" : `Edit ${description}`}
      title={expanded ? "Hide profile settings" : `Edit ${description}`}
      disabled={loading}
      onClick={onToggle}
    >
      {!expanded && speed && <SpeedMark speed={speed} />}
      {!expanded && (
        <span className="profile-settings-summary">
          {loading ? "Loading settings" : summary}
        </span>
      )}
      <span className="profile-settings-caret" aria-hidden="true">
        {loading ? <LoadingSpinner /> : <Chevron size={10} />}
      </span>
    </button>
  );
}
