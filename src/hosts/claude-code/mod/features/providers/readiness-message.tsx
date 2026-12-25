import type { ProviderReadiness } from "../../../../../core/shared/providers/types.ts";
import { Text } from "../../ui/elements.ts";

export const inlineCode = (text: string) => (
  <Text mono size="footnote">
    {text}
  </Text>
);

/** What keeps a worker from starting tasks, with commands and paths as code. */
export const readinessMessage = ({
  message,
  message_parts,
}: ProviderReadiness) =>
  message_parts?.map((part) =>
    typeof part === "string" ? part : inlineCode(part.code),
  ) ?? message;
