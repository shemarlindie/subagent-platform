import {
  checkoutList,
  type CheckoutList,
} from "../../../../../panel/features/projects/approval-settings.ts";
import { Box, Text } from "../../ui/elements.ts";
import { Empty, Help, Loading } from "../../ui/feedback.tsx";
import { PageChevron } from "../../ui/page-chevron.tsx";
import { RowButton } from "../../ui/row-button.tsx";
import { view } from "../../ui/view.ts";

type CheckoutProps = CheckoutList & { page: string; disabled?: boolean };

export function checkoutRows(props: CheckoutProps) {
  const { state, local } = view();
  const { items, empty } = checkoutList(state, props);
  if (!items) return <Loading />;
  if (!items.length) return <Empty>{empty}</Empty>;
  const prefix = props.provider === "codex" ? "folder" : "approval";

  return items.map(({ name, repository, status }, index) => (
    <RowButton
      id={`${prefix}-${index}`}
      label={repository}
      disabled={props.disabled}
      onPress={() => local.navigate(props.page, repository)}
    >
      <Box flexDirection="column" flexGrow={1} flexShrink={1}>
        <Text weight="medium">{name}</Text>
        <Text mono size="footnote">
          {repository}
        </Text>
        {status && <Help>{status}</Help>}
      </Box>
      <PageChevron />
    </RowButton>
  ));
}
