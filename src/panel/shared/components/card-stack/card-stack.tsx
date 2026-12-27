import {
  Children,
  type CSSProperties,
  type ReactElement,
  type ReactNode,
} from "react";

const MAX_PEEK = 2;

type CardStackProps = {
  label: string;
  active: number;
  steps: ReactNode;
  /** Shared controls that keep focus when the front card changes. */
  footer?: ReactNode;
  children: ReactElement[];
};

/** Keep the tallest card's space while only the front card is interactive. */
export function CardStack({
  label,
  active,
  steps,
  footer,
  children,
}: CardStackProps) {
  const count = children.length;

  return (
    <>
      {count > 1 && (
        <div className="card-progress">
          <span className="card-count" aria-live="polite">
            {label} {active + 1} of {count}
          </span>
          <div className="card-steps">{steps}</div>
        </div>
      )}
      <div
        className="card-stack"
        style={{ "--peek": Math.min(count - 1, MAX_PEEK) } as CSSProperties}
      >
        {Children.map(children, (child, index) => {
          const depth = Math.abs(index - active);
          const front = index === active;
          const position = index < active ? "behind" : "ahead";

          return (
            <div
              className="stack-card"
              data-position={front ? "active" : position}
              data-hidden={depth > MAX_PEEK || undefined}
              style={{ "--depth": Math.min(depth, MAX_PEEK) } as CSSProperties}
              aria-hidden={!front || undefined}
              inert={!front}
            >
              {child}
            </div>
          );
        })}
        {footer && <div className="stack-footer">{footer}</div>}
      </div>
    </>
  );
}
