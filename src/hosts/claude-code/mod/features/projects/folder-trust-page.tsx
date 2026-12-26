import {
  folderTrustHelp,
  type FolderDecision,
} from "../../../../../core/shared/projects/folder-trust.ts";
import { folderTrustTitle } from "../../../../../panel/features/projects/approval-settings.ts";
import {
  canManageFolderTrust,
  projectScopeName,
} from "../../../../../panel/features/projects/selectors.ts";
import type { Task } from "../../../../../panel/features/tasks/types.ts";
import { Page } from "../../layout/page.tsx";
import { Action } from "../../ui/action.tsx";
import { Actions } from "../../ui/actions.tsx";
import { Text } from "../../ui/elements.ts";
import { Empty, Failure, Help, Loading } from "../../ui/feedback.tsx";
import { view } from "../../ui/view.ts";
import { CheckoutRow } from "./checkout-row.tsx";

const DETAILS = "preview:trust";
const SETTINGS = "page:trust";

export const openTrust = () => view().local.navigate(DETAILS, true);

export function openFolderList() {
  const { local } = view();
  local.forget(SETTINGS);
  local.navigate(SETTINGS, "");
}

function FolderList() {
  const { state, local } = view();
  const folders = state.projects.filter(canManageFolderTrust);

  return (
    <Page
      title={folderTrustTitle}
      backLabel="Providers"
      onBack={() => local.clear(SETTINGS)}
    >
      {!state.projectsLoaded && <Loading />}
      {state.projectsLoaded && !folders.length && (
        <Empty>No registered folders.</Empty>
      )}
      {folders.map(({ repository }, index) => (
        <CheckoutRow
          id={`folder-${index}`}
          repository={repository}
          onPress={() => local.navigate(SETTINGS, repository)}
        />
      ))}
    </Page>
  );
}

export function FolderTrustPage({ task }: { task?: Task }) {
  const { local, controller, state, host } = view();
  const key = task ? DETAILS : SETTINGS;

  const repository = task
    ? local.get(DETAILS, false) && task.repository
    : local.get<string>(SETTINGS);

  if (repository === "") return <FolderList />;
  if (!repository) return null;
  const read = key + ":read";
  const saving = key + ":busy";
  const failure = key + ":error";

  const { value, loading, error } = local.load(
    `${read}:${state.folderTrustRevision}:${repository}`,
    () => controller.projects.folderTrust(repository),
  );

  const busy = local.get(saving, false);
  const back = task ? () => local.clear(DETAILS) : openFolderList;

  const save = async (choice: FolderDecision["choice"]) => {
    if (!value) return;
    local.set(saving, true);

    try {
      const result = await controller.projects.setFolderTrust({
        repository,
        choice,
        version: value.version,
      });

      if (result.error) {
        local.hold(failure, result.error);
        local.forget(read);
      } else {
        host.notify("Codex folder trust updated");
        back();
        await controller.refresh();
      }
    } finally {
      local.set(saving, false);
    }
  };

  return (
    <Page
      title={projectScopeName(repository, state.projects)}
      subtitle={folderTrustTitle}
      backLabel={task ? "Details" : folderTrustTitle}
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
      {local.get<string>(failure) && (
        <Failure>{local.get<string>(failure)}</Failure>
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
                onPress={() => local.clear(read)}
              />
            )}
      </Actions>
    </Page>
  );
}
