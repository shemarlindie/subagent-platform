import { Tabs } from "@base-ui/react/tabs";

import {
  useController,
  useSnapshot,
} from "../../../app/state/controller-context.tsx";
import type { Snapshot, Tab, Task } from "../../../app/state/types.ts";
import { TabList } from "../../../shared/components/tabs/tab-list.tsx";
import { useActiveTabInView } from "../../../shared/components/tabs/use-active-tab-in-view.ts";
import {
  FileCitationContext,
  FileLinkContext,
} from "../../file-preview/markdown/file-link-context.ts";
import { ActivityPanel } from "../activity/activity-panel.tsx";
import { ChatPanel } from "../chat/chat-panel.tsx";
import { TaskDetails } from "../inspector/task-details.tsx";
import {
  useHostFileOpener,
  useTaskFileOpener,
} from "../shared/use-task-file-opener.ts";
import { canOpenTaskFiles } from "../task-workspace.ts";

function dateTimePreferences({ host }: Snapshot) {
  return { locale: host.locale, timeZone: host.timeZone };
}

type EvidenceTabsProps = { task?: Task; taskId: string };

/** Keeps one tab shell mounted while only its header or content changes with data. */
export function EvidenceTabs({ task, taskId }: EvidenceTabsProps) {
  const controller = useController();
  // Worker messages link files in the task workspace. Codex file citations can
  // name any path, which the host's viewer opens or declines.
  const openWorkspaceFile = useTaskFileOpener(taskId);
  const openCitation = useHostFileOpener();

  const { tab, loadingTaskHistory } = useSnapshot([
    "tab",
    "loadingTaskHistory",
  ]);

  const preferences = useSnapshot(dateTimePreferences);
  const available = useSnapshot((state) => canOpenTaskFiles(state, task));
  const openFile = available ? openWorkspaceFile : undefined;

  const listRef = useActiveTabInView(tab);

  return (
    <FileCitationContext value={openCitation}>
      <Tabs.Root
        className="evidence"
        value={tab}
        onValueChange={(tab) => controller.selection.setTab(tab as Tab)}
      >
        <TabList ref={listRef} label="Task views">
          <Tabs.Tab value="chat" id="tab-chat">
            Chat
          </Tabs.Tab>
          <Tabs.Tab value="activity" id="tab-activity">
            Activity
          </Tabs.Tab>
          <Tabs.Tab value="details" id="tab-details">
            Details
          </Tabs.Tab>
        </TabList>
        {/* Stays mounted so the reading position and draft survive tab switches. */}
        <FileLinkContext value={openFile}>
          <Tabs.Panel
            value="chat"
            className="chat-panel"
            keepMounted
            aria-busy={!task || loadingTaskHistory === task.id || undefined}
          >
            <ChatPanel task={task} taskId={taskId} />
          </Tabs.Panel>
          <ActivityPanel
            task={task}
            taskId={taskId}
            preferences={preferences}
          />
        </FileLinkContext>
        <Tabs.Panel
          value="details"
          aria-busy={(!task && tab === "details") || undefined}
        >
          <TaskDetails task={task} preferences={preferences} />
        </Tabs.Panel>
      </Tabs.Root>
    </FileCitationContext>
  );
}
