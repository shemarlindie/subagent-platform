import { projectScopeName } from "../../../../../panel/features/projects/selectors.ts";
import { Box, Text } from "../../ui/elements.ts";
import { Help } from "../../ui/feedback.tsx";
import { PageChevron } from "../../ui/page-chevron.tsx";
import { RowButton } from "../../ui/row-button.tsx";
import { view } from "../../ui/view.ts";

interface CheckoutRowProps {
  id: string;
  repository: string;
  status?: string;
  disabled?: boolean;
  onPress: () => void;
}

export function CheckoutRow({
  id,
  repository,
  status,
  disabled,
  onPress,
}: CheckoutRowProps) {
  return (
    <RowButton id={id} label={repository} disabled={disabled} onPress={onPress}>
      <Box flexDirection="column" flexGrow={1} flexShrink={1}>
        <Text weight="medium">
          {projectScopeName(repository, view().state.projects)}
        </Text>
        <Text mono size="footnote">
          {repository}
        </Text>
        {status && <Help>{status}</Help>}
      </Box>
      <PageChevron />
    </RowButton>
  );
}
