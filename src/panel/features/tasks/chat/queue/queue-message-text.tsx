import { memo, useRef } from "react";

import { slashCommand } from "../../../../../core/shared/tasks/conversation/commands.ts";
import type { QueuedMessage } from "../../../../../core/shared/tasks/model.ts";
import { useClampOverflow } from "../../../../shared/components/clamped-text/use-clamp-overflow.ts";
import { TooltipWrapper } from "../../../../shared/components/tooltip.tsx";
import { CommandText } from "../../shared/command-text.tsx";

type QueueMessageTextProps = {
  message: string | QueuedMessage;
  front?: boolean;
  className?: string;
};

/**
 * A queued or steer message, clamped to a few lines. Hovering or focusing a
 * clamped message shows all of it in a tooltip, outside the queue's height
 * limit.
 */
export const QueueMessageText = memo(function QueueMessageText({
  message,
  front,
  className,
}: QueueMessageTextProps) {
  const text = typeof message === "string" ? message : message.message;

  const content =
    typeof message === "string" ? (
      text
    ) : (
      <>
        {message.from === "parent" && (
          <span className="chat-queue-sender">Parent agent · </span>
        )}
        {front && message.recorded && slashCommand(text) && (
          <span className="chat-queue-note">Runs next · </span>
        )}
        <CommandText text={text} />
        {message.attachment_titles?.length ? (
          <small className="chat-queue-note">
            {" "}
            · {message.attachment_titles.join(", ")}
          </small>
        ) : null}
      </>
    );

  const ref = useRef<HTMLParagraphElement>(null);
  const overflowing = useClampOverflow(ref, true, content);

  return (
    <TooltipWrapper
      label={text}
      content={<span className="chat-queue-tooltip">{text}</span>}
      triggerLabel={null}
      disabled={!overflowing}
    >
      {/* Focusable only when clamped, so the keyboard can open the tooltip. */}
      <p
        ref={ref}
        className={["chat-queue-text", className].filter(Boolean).join(" ")}
        tabIndex={overflowing ? 0 : undefined}
      >
        {content}
      </p>
    </TooltipWrapper>
  );
});
