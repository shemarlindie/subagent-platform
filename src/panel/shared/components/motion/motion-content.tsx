import type { Key, ReactNode } from "react";

type MotionTag = "span" | "strong" | "div";

interface MotionContentProps {
  changeKey: Key | null | undefined;
  as?: MotionTag;
  className?: string;
  children: ReactNode;
}

/** Replaces changing content with a keyed element that enters using the shared motion style. */
export function MotionContent({
  changeKey,
  as: Tag = "span",
  className,
  children,
}: MotionContentProps) {
  const classes = ["motion-swap", className].filter(Boolean).join(" ");

  return (
    <Tag key={changeKey} className={classes}>
      {children}
    </Tag>
  );
}
