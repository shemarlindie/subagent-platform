import type { ProviderReadiness } from "../../../core/shared/providers/types.ts";

/** What keeps a worker from starting tasks, with commands and paths as code. */
export function ReadinessMessage({
  readiness: { message, message_parts },
}: {
  readiness: ProviderReadiness;
}) {
  return (
    message_parts?.map((part, index) =>
      typeof part === "string" ? part : <code key={index}>{part.code}</code>,
    ) ?? message
  );
}
