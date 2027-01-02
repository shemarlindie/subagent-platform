import type { RenderChildren } from "claude-code";

import {
  CONNECTION,
  connectionTrouble,
} from "../../../../panel/app/state/connection.ts";
import { IconAction } from "../ui/action.tsx";
import { Box, Text, type PressProps } from "../ui/elements.ts";
import { drawsButtonCards, isTerminal, view } from "../ui/view.ts";
import { Frame } from "./frame.tsx";

type HeadingProps = {
  title: RenderChildren;
  /** Shown beside a text title. */
  titleInfo?: RenderChildren;
  subtitle?: string | undefined;
  back?: PressProps;
  actions?: RenderChildren;
};

/** Let full button labels wrap onto another line when they compete with the title. */
export const Heading = ({
  title,
  titleInfo,
  subtitle,
  back,
  actions,
}: HeadingProps) => {
  const { connection } = view().state;
  const wrap = !drawsButtonCards();

  const warning = connectionTrouble(connection);

  if (warning) {
    subtitle = connection === CONNECTION.failed ? "Offline" : "Reconnecting…";
  }

  return (
    <Box
      columnGap={isTerminal() ? 1 : 0.4}
      alignItems="center"
      {...(wrap && { flexWrap: "wrap", rowGap: "xs" })}
    >
      {back && <IconAction {...back} icon="back" />}
      <Box
        flexDirection="column"
        {...(wrap ? { flexShrink: 1 } : { width: 0 })}
        flexGrow={1}
        paddingRight={actions ? "xs" : 0}
      >
        {typeof title === "string" ? (
          <Box alignItems="center" columnGap="xs">
            <Text size="heading" weight="semibold" wrap="truncate-end">
              {title}
            </Text>
            {titleInfo}
          </Box>
        ) : (
          title
        )}
        {subtitle && (
          <Text
            size="footnote"
            wrap="truncate-end"
            {...(warning ? { color: "warning" } : { dimColor: true })}
          >
            {subtitle}
          </Text>
        )}
      </Box>
      {actions}
    </Box>
  );
};

type PageProps = Pick<HeadingProps, "titleInfo" | "subtitle" | "actions"> & {
  title: string;
  backLabel: string;
  backDisabled?: boolean;
  onBack: () => unknown;
  footer?: RenderChildren;
  children: RenderChildren;
};

/** A page that takes the pane's place until the user goes back. */
export const Page = ({
  backLabel,
  backDisabled,
  onBack,
  footer,
  children,
  ...heading
}: PageProps) => (
  <Frame
    footer={footer}
    header={
      <Heading
        {...heading}
        back={{
          id: "page-back",
          label: backLabel,
          disabled: backDisabled,
          onPress: onBack,
        }}
      />
    }
  >
    <Box flexDirection="column" gap="md">
      {children}
    </Box>
  </Frame>
);

/** Footer links at opposite edges, wrapping when the pane is narrow. */
export const PageLinks = ({ children }: { children: RenderChildren }) => (
  <Box
    alignItems="center"
    justifyContent="space-between"
    flexWrap="wrap"
    gap="xs"
  >
    {children}
  </Box>
);
