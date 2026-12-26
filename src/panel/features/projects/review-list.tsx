import { Dialog } from "@base-ui/react/dialog";

import { useSnapshot } from "../../app/state/controller-context.tsx";
import { Button } from "../../shared/components/button/button.tsx";
import { Chevron } from "../../shared/components/chevron.tsx";
import { StartReviewCard } from "./start-review-card.tsx";
import { reviewCount } from "./start-review.ts";

/** The current chat's pending starts remain reachable with any project filter. */
export function ReviewList() {
  const { projectReviews } = useSnapshot(["projectReviews"]);
  if (!projectReviews?.length) return null;

  return (
    <Dialog.Root>
      <Dialog.Trigger
        render={<Button className="review-link" variant="ghost" />}
      >
        <strong>Needs you</strong>
        <span>{reviewCount(projectReviews.length)}</span>
        <Chevron />
      </Dialog.Trigger>
      <Dialog.Portal>
        <Dialog.Backdrop className="dialog-overlay" />
        <Dialog.Popup className="dialog review-list">
          <div className="review-heading">
            <Dialog.Title>Needs you</Dialog.Title>
            <Dialog.Close render={<Button variant="ghost" />}>
              Close
            </Dialog.Close>
          </div>
          {projectReviews.map((group) => (
            <StartReviewCard key={group.id} review={group} />
          ))}
        </Dialog.Popup>
      </Dialog.Portal>
    </Dialog.Root>
  );
}
