import { displayTitle } from "../../../../../panel/features/attachments/attachment-display.ts";
import { canOpenTaskFiles } from "../../../../../panel/features/tasks/task-workspace.ts";
import type { Task } from "../../../../../panel/features/tasks/types.ts";
import { Page } from "../../layout/page.tsx";
import { Action, BackAction } from "../../ui/action.tsx";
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
import { backToConversation, type Preview } from "./preview.ts";

type FileReferenceProps = { task: Task; path: string; workspace?: boolean };

function FileReference({ task, path, workspace }: FileReferenceProps) {
  const { state, local, controller, surface } = view();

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
      {...backToConversation}
      footer={
        <FileActions path={resolved ?? path} openable={Boolean(resolved)} />
      }
    >
      <Text weight="medium">{path}</Text>
      {resolved && surface === "desktop" && (
        <Markdown text={fileLink(resolved)} />
      )}
      {read?.loading && <Loading />}
      {read?.error && <Failure>{read.error}</Failure>}
    </Page>
  );
}

export function PreviewPage({ task, item }: { task: Task; item: Preview }) {
  const { state, local, surface } = view();

  switch (item.kind) {
    case "text": {
      const { text, id } = item.message;
      const key = `preview:message-part:${id}`;
      const chunks = text.match(/[\s\S]{1,24000}/gu) ?? [];
      const part = local.get(key, 0);

      return (
        <Page
          title="Full message"
          subtitle={`Part ${part + 1} of ${chunks.length}`}
          {...backToConversation}
          actions={
            <Action
              id="copy-full"
              label={copyLabel("copy-full", "Copy")}
              onPress={copyPress("copy-full", text)}
            />
          }
          footer={
            surface === "desktop" && (
              <Box>
                <BackAction
                  id="message-back"
                  label={backToConversation.backLabel}
                  onPress={backToConversation.onBack}
                />
              </Box>
            )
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
          {...backToConversation}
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
          {...backToConversation}
        >
          <ChildRows child={child?.kind === "child" ? child : item} />
        </Page>
      );
    }

    case "visual":
      return (
        <Page
          title={item.title}
          subtitle="Worker visual"
          {...backToConversation}
        >
          <Visual task={task} item={item} />
        </Page>
      );

    case "reference":
      return <FileReference task={task} path={item.path} />;
    case "task-file":
      return <FileReference task={task} path={item.path} workspace />;
  }
}
