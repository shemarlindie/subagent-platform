import type { Task } from "../../../app/state/types.ts";
import { StructuredValue } from "../shared/structured-value.tsx";
import { valueLabel } from "../shared/value-text.ts";

/** Keep the provider's display input together, with its description above the fields. */
export function permissionInputDetails({
  input,
  presentation,
}: NonNullable<Task["pending_input"]>) {
  const { description, ...fields } = presentation?.input ?? input;
  const text = typeof description === "string" ? description : undefined;
  const count = Object.keys(fields).length;
  let details;

  if (count) {
    const { command } = fields;

    details = (
      <div className="permission-details">
        {count === 1 && typeof command === "string" && command.trim() ? (
          <>
            <span className="visually-hidden">{valueLabel("command")}</span>
            <pre>{command}</pre>
          </>
        ) : (
          <StructuredValue value={fields} />
        )}
      </div>
    );
  } else if (!text) {
    details = (
      <p className="permission-empty">No additional details provided.</p>
    );
  }

  return { description: text, details };
}
