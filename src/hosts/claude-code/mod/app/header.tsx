import { singleChatProject } from "../../../../panel/features/projects/chat-projects.ts";
import { projectScopeName } from "../../../../panel/features/projects/selectors.ts";
import { openListPage } from "../features/tasks/list-view.ts";
import { PendingUpdatesButton } from "../features/tasks/pending-updates-button.tsx";
import { Heading } from "../layout/page.tsx";
import { PANE_TITLE } from "../runtime/host.ts";
import { IconAction } from "../ui/action.tsx";
import { Box } from "../ui/elements.ts";
import { drawsButtonCards, view } from "../ui/view.ts";

/** What the list covers, or the service's status when it needs attention. */
function statusText() {
  const { state } = view();
  if (state.updating) return "Updates once running turns finish";
  if (!state.conversation) return "All conversations";
  const only = singleChatProject(state);

  return only
    ? `${projectScopeName(only, state.projects)} · This conversation`
    : "This conversation";
}

/**
 * The task list's title, scope and main actions. Outside a conversation it
 * names the project shown and leads back to the conversation.
 */
export function Header({ canSearch }: { canSearch: boolean }) {
  const { state, showSession } = view();
  const { conversation, project, repository, projects } = state;

  return (
    <Heading
      title={
        conversation
          ? PANE_TITLE
          : projectScopeName(project ?? repository, projects)
      }
      subtitle={statusText()}
      back={
        conversation
          ? undefined
          : {
              id: "list-back",
              label: "This conversation",
              disabled: state.busy,
              onPress: () => showSession(),
            }
      }
      actions={
        <Box
          gap="xs"
          alignItems="center"
          flexWrap="wrap"
          flexShrink={drawsButtonCards() ? 0 : 1}
        >
          {conversation && <PendingUpdatesButton />}
          {canSearch && (
            <IconAction
              id="search-tasks"
              icon="search"
              label="Search tasks"
              onPress={() => openListPage("search")}
            />
          )}
          <IconAction
            id="list-manage"
            icon="more"
            label="Manage"
            onPress={() => openListPage("manage")}
          />
        </Box>
      }
    />
  );
}
