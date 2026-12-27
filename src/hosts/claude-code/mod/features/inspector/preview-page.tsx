import { displayTitle } from "../../../../../panel/features/attachments/attachment-display.ts";
import { canOpenTaskFiles } from "../../../../../panel/features/tasks/task-workspace.ts";
import type { Task } from "../../../../../panel/features/tasks/types.ts";
import { Page } from "../../layout/page.tsx";
import { Action } from "../../ui/action.tsx";
import { copyLabel, copyPress } from "../../ui/copied.ts";
import { Box, Markdown, Text } from "../../ui/elements.ts";
import { Failure, Loading } from "../../ui/feedback.tsx";
import { view } from "../../ui/view.ts";
import { AttachmentContent } from "../attachments/message-attachments.tsx";
import { ChildRows } from "../chat/child-agents.tsx";
import { ReplyActions } from "../chat/outcome.tsx";
import { Visual } from "../chat/visual.tsx";
import { FileActions } from "../files/file-actions.tsx";
import { fileLink, WorkerMarkdown } from "../files/worker-markdown.tsx";
import { closePreview, type Preview } from "./preview.ts";

type FileReferenceProps = { task: Task; path: string; workspace?: boolean };

/** Only a recorded edit can request a workspace path. Citations are text. */
function FileReference({ task, path, workspace }: FileReferenceProps) {
  const { state, local, controller } = view();

  const read =
    workspace && canOpenTaskFiles(state, task)
      ? local.load("preview:inspect:file", () =>
          controller.tool<{ path: string }>("app_get_task_file_path", {
            task_id: task.id,
            path,
          }),
        )
      : undefined;

  const resolved = read?.value?.path;

  return (
    <Page
      title={workspace ? "File link" : "File reference"}
      subtitle={task.title}
      backLabel="Back"
      onBack={closePreview}
      footer={
        <FileActions path={resolved ?? path} openable={Boolean(resolved)} />
      }
    >
      <Text weight="medium">{path}</Text>
      {resolved && view().surface === "desktop" && (
        <Markdown text={fileLink(resolved)} />
      )}
      {read?.loading && <Loading />}
      {read?.error && <Failure>{read.error}</Failure>}
    </Page>
  );
}

export function PreviewPage({ task, item }: { task: Task; item: Preview }) {
  const { state } = view();
  const back = { backLabel: "Back", onBack: closePreview };

  switch (item.kind) {
    case "text": {
      const { local } = view();
      const { text, id } = item.message;
      const key = `preview:message-part:${id}`;
      const chunks = text.match(/[\s\S]{1,24000}/gu) ?? [];
      const part = local.get(key, 0);

      return (
        <Page
          title="Full message"
          subtitle={`Part ${part + 1} of ${chunks.length}`}
          {...back}
          actions={
            <Action
              id="copy-full"
              label={copyLabel("copy-full", "Copy")}
              onPress={copyPress("copy-full", text)}
            />
          }
        >
          {chunks.length > 1 && (
            <Box gap="xs">
              <Action
                id="message-prev"
                label="Previous"
                disabled={!part}
                onPress={() => local.navigate(key, part - 1)}
              />
              <Action
                id="message-next"
                label="Next"
                disabled={part + 1 >= chunks.length}
                onPress={() => local.navigate(key, part + 1)}
              />
            </Box>
          )}
          <WorkerMarkdown
            text={chunks[part] ?? ""}
            folder={task.workspace ?? task.repository}
          />
        </Page>
      );
    }

    case "reply":
      return <ReplyActions task={task} message={item.message} />;
    case "attachment":
      return (
        <Page
          title={displayTitle(item.attachment)}
          subtitle="Attachment"
          {...back}
        >
          <AttachmentContent task={task} attachment={item.attachment} />
        </Page>
      );

    case "child": {
      const child = state.chat?.items.find(
        (row) => row.kind === "child" && row.id === item.id,
      );

      return (
        <Page
          title={item.name}
          subtitle={`Child agent · Turn ${item.turn}`}
          {...back}
        >
          <ChildRows child={child?.kind === "child" ? child : item} />
        </Page>
      );
    }

    case "visual":
      return (
        <Page title={item.title} subtitle="Worker visual" {...back}>
          <Visual task={task} item={item} />
        </Page>
      );

    case "reference":
      return <FileReference task={task} path={item.path} />;
    case "task-file":
      return <FileReference task={task} path={item.path} workspace />;
  }
}
