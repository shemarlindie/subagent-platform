import type { RenderChildren } from "claude-code";

import { Box, Text } from "./elements.ts";
import { Icon } from "./icon.tsx";
import { Marked } from "./marked.tsx";
import { RowBody, RowButton, RowDetail } from "./row-button.tsx";
import { view } from "./view.ts";

type DisclosureProps = {
  id: string;
  title: string;
  detail?: string;
  /** Muted supporting text, smaller than the content around it. */
  quiet?: boolean;
  /** Open until the user closes it. */
  initiallyOpen?: boolean;
  /** Draws the content only while open. */
  content: () => RenderChildren;
};

/** Label-only surfaces and assistive tools cannot see the disclosure arrow. */
export const disclosureLabel = (title: string, open: boolean) =>
  title + (open ? ", expanded" : ", collapsed");

/** The same toggle can head a marked section or a full-width list. */
export function disclosureState(id: string, initiallyOpen = false) {
  const { local } = view();
  const key = `open:${id}`;
  const open = local.get(key, initiallyOpen);

  return {
    open,
    button: (title: string) => ({
      id: `disclosure-${id}`,
      label: disclosureLabel(title, open),
      onPress: () => local.set(key, !open),
    }),
  };
}

/** A row that shows or hides the content below it. */
export function Disclosure({
  id,
  title,
  detail,
  quiet = false,
  initiallyOpen,
  content,
}: DisclosureProps) {
  const { open, button } = disclosureState(id, initiallyOpen);

  return (
    <Box flexDirection="column">
      <RowButton {...button(title)}>
        <DisclosureRow
          open={open}
          title={title}
          detail={detail}
          quiet={quiet}
        />
      </RowButton>
      {open && (
        <Box flexDirection="column" paddingY="xs">
          <RowBody>{content()}</RowBody>
        </Box>
      )}
    </Box>
  );
}

type DisclosureRowProps = Pick<
  DisclosureProps,
  "title" | "detail" | "quiet"
> & {
  open: boolean;
  /** Cuts a long title short instead of moving the detail below it. */
  oneLine?: boolean;
};

/** What a button that shows or hides content holds. */
export const DisclosureRow = ({
  open,
  title,
  detail,
  quiet = false,
  oneLine,
}: DisclosureRowProps) => (
  <Marked mark={<Icon name={open ? "open" : "closed"} size={9} dim />}>
    <Box
      columnGap={1}
      flexWrap={oneLine ? "nowrap" : "wrap"}
      alignItems="center"
      flexShrink={1}
    >
      <Text
        dimColor={quiet}
        size={quiet ? "footnote" : "body"}
        weight={quiet ? "regular" : "medium"}
        wrap="truncate-end"
      >
        {title}
      </Text>
      <RowDetail>{detail}</RowDetail>
    </Box>
  </Marked>
);
