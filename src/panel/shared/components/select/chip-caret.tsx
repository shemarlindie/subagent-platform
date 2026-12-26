import { Chevron } from "../chevron.tsx";
import { LoadingSpinner } from "../loading-spinner/loading-spinner.tsx";

/** Show progress in place of the chip's caret while its options load. */
export function ChipCaret({ loading }: { loading: boolean }) {
  return (
    <span className="chip-caret" aria-hidden="true">
      {loading ? <LoadingSpinner /> : <Chevron size={10} />}
    </span>
  );
}
