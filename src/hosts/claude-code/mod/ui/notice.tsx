import type { RenderChildren } from "claude-code";

import { IconAction, type PressProps } from "./action.tsx";
import { Card } from "./card.tsx";
import { Box, Text } from "./elements.ts";
import { Icon } from "./icon.tsx";
import { Marked } from "./marked.tsx";

type NoticeProps = {
  tone: "info" | "warning" | "error";
  heading?: string;
  message?: RenderChildren;
  dismiss?: Pick<PressProps, "id" | "onPress">;
  children?: RenderChildren;
};

/** Keep both icons on the first line and leave the full width for actions below. */
export function Notice({
  tone,
  heading,
  message,
  dismiss,
  children,
}: NoticeProps) {
  const warning = tone === "warning" || tone === "error";

  return (
    <Card tone={tone}>
      <Marked lines mark={<Icon name={warning ? "alert" : "info"} />}>
        <Box flexDirection="column" flexGrow={1} flexShrink={1}>
          {heading && <Text weight="semibold">{heading}</Text>}
          {message && <Text>{message}</Text>}
        </Box>
        {dismiss && (
          // Let the button's own padding occupy one cell of the card's inset.
          <Box height={1} flexShrink={0} alignItems="center" marginRight={-1}>
            <IconAction {...dismiss} icon="close" label="Dismiss" />
          </Box>
        )}
      </Marked>
      {children}
    </Card>
  );
}
