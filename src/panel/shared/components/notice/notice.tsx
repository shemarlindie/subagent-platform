import type { ComponentProps, ReactNode } from "react";

import { ClampedText } from "../clamped-text/clamped-text.tsx";
import { Icon, type IconName } from "../icons/icons.tsx";

type NoticeProps = ComponentProps<"div"> & {
  tone: "plain" | "info" | "warning" | "error";
  icon?: IconName;
  heading?: ReactNode;
  message: ReactNode;
  metadata?: ReactNode;
  inlineAction?: ReactNode;
  actions?: ReactNode;
};

/** A message with an optional inline action. Children span the full width above the action row. */
export function Notice({
  tone,
  icon = tone === "warning" || tone === "error" ? "alert-triangle" : "info",
  heading,
  message,
  metadata,
  inlineAction,
  actions,
  children,
  className,
  ...props
}: NoticeProps) {
  const prompt = Boolean(heading && metadata);
  const body = message && <div className="notice-message">{message}</div>;

  return (
    <div
      {...props}
      className={className ? `notice ${className}` : "notice"}
      data-tone={tone}
      data-prompt={prompt || undefined}
    >
      <div className="notice-row">
        <div className="notice-summary">
          <Icon name={icon} size={15} className="notice-icon" />
          <div className="notice-copy">
            {heading && <h3>{heading}</h3>}
            {!prompt && body}
            {metadata && <div className="notice-meta">{metadata}</div>}
          </div>
        </div>
        {inlineAction}
      </div>
      {prompt && body}
      {children}
      {actions && <div className="notice-actions">{actions}</div>}
    </div>
  );
}

/** Expandable text for long requests in the panel. */
export function NoticeText({ children }: { children: ReactNode }) {
  return <ClampedText className="notice-text">{children}</ClampedText>;
}
