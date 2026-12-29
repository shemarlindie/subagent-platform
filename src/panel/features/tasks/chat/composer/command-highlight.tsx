import type { RefObject } from "react";

import type { ProviderCommand } from "../../../../../core/shared/providers/types.ts";

type CommandHighlightProps = {
  ref: RefObject<HTMLDivElement | null>;
  command: ProviderCommand;
  name: string;
  rest: string;
};

/**
 * Paints the draft behind its transparent textarea, coloring the command and
 * showing its argument hint until an argument is typed.
 */
export function CommandHighlight({
  ref,
  command,
  name,
  rest,
}: CommandHighlightProps) {
  return (
    <div ref={ref} className="command-highlight" aria-hidden="true">
      <span className="command-highlight-name">{name}</span>
      {rest}
      {command.argument_hint && /^ +$/.test(rest) && (
        <span className="command-highlight-hint">{command.argument_hint}</span>
      )}
    </div>
  );
}
