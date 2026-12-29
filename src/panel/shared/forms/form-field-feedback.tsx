import { Presence } from "../components/motion/presence.tsx";

export interface FieldMessageProps {
  id?: string;
  message?: string;
  className?: string;
}

/** Shares the accessible markup and enter/exit motion for field messages. */
export function FormFieldFeedback({
  id,
  message,
  className,
  kind,
}: FieldMessageProps & { kind: "error" | "hint" }) {
  const classes = [
    kind === "error" ? "form-error form-field-error" : "form-field-hint",
    className,
  ]
    .filter(Boolean)
    .join(" ");

  return (
    <Presence show={Boolean(message)}>
      <p
        id={id}
        className={classes}
        role={kind === "error" ? "alert" : undefined}
      >
        {message}
      </p>
    </Presence>
  );
}
