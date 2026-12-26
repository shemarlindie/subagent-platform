import {
  folderTrustHelp,
  type FolderDecision,
  type FolderTrust,
  type TrustPrompt,
} from "../../../../../core/shared/projects/folder-trust.ts";
import type { Task } from "../../../../../panel/features/tasks/types.ts";
import { Page } from "../../layout/page.tsx";
import { Action } from "../../ui/action.tsx";
import { Actions } from "../../ui/actions.tsx";
import { Text } from "../../ui/elements.ts";
import { Failure, Help, Loading } from "../../ui/feedback.tsx";
import { view } from "../../ui/view.ts";

const OPEN = "preview:trust";
const READ = OPEN + ":read";
const BUSY = OPEN + ":busy";
const ERROR = OPEN + ":error";

export const openTrust = () => view().local.navigate(OPEN, true);

/** Details links directly to the same native choice as Manage projects. */
export function FolderTrustPage({ task }: { task: Task }) {
  const { local, controller, state, host } = view();
  if (!local.get(OPEN, false)) return null;
  const { provider, repository } = task;

  const { value, loading, error } = local.load(
    READ + ":" + state.folderTrustRevision,
    () =>
      controller.tool<FolderTrust>("app_read_folder_trust", {
        provider,
        repository,
      }),
  );

  const busy = local.get(BUSY, false);
  const back = () => local.clear(OPEN);

  const save = async (choice: FolderDecision["choice"]) => {
    if (!value) return;
    local.set(BUSY, true);

    try {
      const result = await controller.tool<TrustPrompt>(
        "app_write_folder_trust",
        { provider, repository, choice, version: value.version },
      );

      if (result.error) {
        local.hold(ERROR, result.error);
        local.forget(READ);
      } else {
        host.notify("Codex folder trust updated");
        back();
        await controller.refresh();
      }
    } finally {
      local.set(BUSY, false);
    }
  };

  return (
    <Page
      title="Codex folder trust"
      backLabel="Details"
      backDisabled={busy}
      onBack={back}
    >
      <Text mono>{repository}</Text>
      {loading && <Loading />}
      {value && <Text>Current status · {value.effective ?? "undecided"}</Text>}
      {value?.source && value.source !== repository && (
        <Help>Inherited from {value.source}</Help>
      )}
      <Help>{folderTrustHelp}</Help>
      {error && <Failure>{error}</Failure>}
      {local.get<string>(ERROR) && (
        <Failure>{local.get<string>(ERROR)}</Failure>
      )}
      <Actions>
        {value
          ? (["untrusted", "trusted"] as const).map((choice) => (
              <Action
                id={choice}
                label={choice === "trusted" ? "Trust folder" : "Mark untrusted"}
                disabled={busy || !state.connected}
                onPress={() => save(choice)}
              />
            ))
          : error && (
              <Action
                id="trust-retry"
                label="Retry"
                onPress={() => local.clear(READ)}
              />
            )}
      </Actions>
    </Page>
  );
}
