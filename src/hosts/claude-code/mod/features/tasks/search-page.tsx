import { Page } from "../../layout/page.tsx";
import { Box } from "../../ui/elements.ts";
import { Loading } from "../../ui/feedback.tsx";
import { SearchField } from "../../ui/field.tsx";
import { sectionGap, view } from "../../ui/view.ts";
import { ListControls, scopeSubtitle } from "./list-controls.tsx";
import { leaveListPage } from "./list-view.ts";
import { Pages, taskListRows, TaskRows } from "./task-list.tsx";

/** Finds tasks in this conversation or across all conversations. */
export function SearchPage() {
  const { controller, state, local } = view();
  const rows = taskListRows();

  return (
    <Page
      title="Search tasks"
      subtitle={scopeSubtitle()}
      backLabel="Tasks"
      footer={<Pages rows={rows} />}
      onBack={() => {
        local.forget("search:task-search");
        controller.setSearch("");
        leaveListPage();
      }}
    >
      <Box flexDirection="column" gap={sectionGap()}>
        <SearchField
          id="task-search"
          placeholder="Search tasks"
          hint="Search by title, description, or ID."
          value={state.search}
          searching={rows?.searching}
          autoFocus
          onInput={(value) => controller.setSearch(value)}
        />
        <ListControls rows={rows} search />
        {rows ? <TaskRows rows={rows} /> : <Loading label="Loading tasks…" />}
      </Box>
    </Page>
  );
}
