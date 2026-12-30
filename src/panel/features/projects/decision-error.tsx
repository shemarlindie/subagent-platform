function focusError(error: HTMLParagraphElement | null) {
  error?.focus();
}

/** A failed decision can leave focus on a disabled button and the error out of view. */
export function DecisionError({ message }: { message?: string }) {
  if (!message) return null;

  return (
    <p className="form-error" role="alert" tabIndex={-1} ref={focusError}>
      {message}
    </p>
  );
}
