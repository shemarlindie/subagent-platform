import type {
  ApprovalTurn,
  ApprovalView,
} from "../../../../../core/shared/projects/project-approval.ts";
import {
  approvalsTitle,
  revokeHelp,
  revokeSetting,
  serverHelp,
  serverSetting,
  serverStatus,
  stopHelp,
} from "../../../../../panel/features/projects/approval-settings.ts";
import { projectDisplayName } from "../../../../../panel/features/projects/selectors.ts";
import { Page } from "../../layout/page.tsx";
import { Action } from "../../ui/action.tsx";
import { Actions } from "../../ui/actions.tsx";
import { Box, Text } from "../../ui/elements.ts";
import { Empty, Failure, Help, Loading } from "../../ui/feedback.tsx";
import { Notice } from "../../ui/notice.tsx";
import { PageChevron } from "../../ui/page-chevron.tsx";
import { RowButton } from "../../ui/row-button.tsx";
import { Switch } from "../../ui/switch.tsx";
import { view } from "../../ui/view.ts";

const PAGE = "page:approvals";
const READ = PAGE + ":read";
const ACTIVE = PAGE + ":active";
const BUSY = PAGE + ":busy";
const EDIT = PAGE + ":edit";

export function openApprovals(repository = "") {
  const { local } = view();
  local.forget(PAGE);
  local.navigate(PAGE, repository);
}

/** A user can stop each turn still running with the previous scope. */
function RunningTurns({ turns }: { turns: ApprovalTurn[] }) {
  const { local, controller, state, host } = view();

  const stop = async (turn: ApprovalTurn) => {
    local.set(BUSY, true);

    try {
      const { stopped } = await controller.projects.stopTurn(turn);

      local.set(
        ACTIVE,
        turns.filter((t) => t !== turn),
      );

      host.notify(stopped ? "Turn stopped" : "Turn already ended");
    } finally {
      local.set(BUSY, false);
    }
  };

  return (
    <Notice heading="Work in progress" tone="warning">
      <Help>{stopHelp}</Help>
      {turns.map((turn) => (
        <Box key={turn.task_id} alignItems="center" gap="sm">
          <Box flexGrow={1} flexShrink={1}>
            <Text>{turn.title}</Text>
          </Box>
          <Action
            id={`stop-${turn.task_id}`}
            label="Stop now"
            disabled={local.get(BUSY, false) || !state.connected}
            onPress={() => stop(turn)}
          />
        </Box>
      ))}
    </Notice>
  );
}

type CheckoutProps = { approval: ApprovalView; back: () => void };

function Checkout({ approval, back }: CheckoutProps) {
  const { local, state, controller, host } = view();
  const { repository, version, paused, servers } = approval;
  const key = `${EDIT}:${version}`;
  const confirming = key + ":revoke";
  const checked = paused ? servers : local.get(key, servers);
  const busy = local.get(BUSY, false);
  const disabled = busy || !state.connected;

  const save = async (value: boolean | null) => {
    local.set(BUSY, true);

    try {
      const turns = await controller.projects.saveApproval(approval, value);
      local.hold(ACTIVE, turns);

      host.notify(
        value === null ? "Project settings revoked" : "Server choice saved",
      );

      back();
    } finally {
      local.forget(READ);
      local.set(BUSY, false);
    }
  };

  return (
    <Page
      title={projectDisplayName(approval)}
      backLabel={approvalsTitle}
      backDisabled={busy}
      onBack={back}
    >
      <Text mono>{repository}</Text>
      {local.get(confirming, false) ? (
        <Notice tone="warning" heading={revokeSetting + "?"}>
          <Help>{revokeHelp}</Help>
          <Actions>
            <Action
              id="cancel-revoke"
              label="Cancel"
              disabled={busy}
              onPress={() => local.set(confirming, false)}
            />
            <Action
              id="confirm-revoke"
              label="Revoke"
              disabled={disabled}
              onPress={() => save(null)}
            />
          </Actions>
        </Notice>
      ) : (
        <Box flexDirection="column" gap="lg">
          <Switch
            id="project-mcp"
            label={serverSetting}
            checked={checked}
            help={serverHelp(approval, checked)}
            disabled={!!paused || disabled}
            onChange={(value) => local.set(key, value)}
          />
          <Actions>
            <Action
              id="discard-approval"
              label="Discard"
              quiet
              disabled={busy || servers === checked}
              onPress={() => local.set(key, servers)}
            />
            <Action
              id="save-approval"
              label="Save"
              primary
              disabled={disabled || servers === checked}
              onPress={() => save(checked)}
            />
          </Actions>
          <Box>
            <Action
              id="revoke-approval"
              label={revokeSetting}
              disabled={disabled}
              onPress={() => local.set(confirming, true)}
            />
          </Box>
        </Box>
      )}
    </Page>
  );
}

/** Editing an approval never edits the surrounding provider form. */
export function ProjectApprovals() {
  const { local, controller, state } = view();
  const path = local.get<string>(PAGE);
  if (path === undefined) return null;

  const { value, loading, error } = local.load(
    READ + ":" + state.folderTrustRevision,
    () => controller.projects.approvals(),
  );

  const list = value?.filter((entry) => entry.provider === "claude") ?? [];
  const selected = path && list.find((row) => row.repository === path);
  const active = local.get<ApprovalTurn[]>(ACTIVE, []);

  const back = () => {
    local.forget(EDIT);
    local.navigate(PAGE, "");
  };

  if (selected) return <Checkout approval={selected} back={back} />;

  return (
    <Page
      title={approvalsTitle}
      backLabel="Providers"
      backDisabled={local.get(BUSY, false)}
      onBack={() => local.clear(PAGE)}
    >
      {active.length > 0 && <RunningTurns turns={active} />}
      {loading && <Loading />}
      {error && (
        <Box flexDirection="column" gap="sm">
          <Failure>{error}</Failure>
          <Action
            id="retry-approvals"
            label="Retry"
            onPress={() => local.clear(READ)}
          />
        </Box>
      )}
      {value && !list.length && <Empty>No approved checkouts.</Empty>}
      {value && path && list.length > 0 && (
        <Help>No saved approval for {path}.</Help>
      )}
      {list.map((row, index) => (
        <RowButton
          id={`approval-${index}`}
          label={row.repository}
          disabled={local.get(BUSY, false)}
          onPress={() => local.navigate(PAGE, row.repository)}
        >
          <Box flexDirection="column" flexGrow={1} flexShrink={1}>
            <Text weight="medium">{projectDisplayName(row)}</Text>
            <Text mono size="footnote">
              {row.repository}
            </Text>
            <Help>{serverStatus(row)}</Help>
          </Box>
          <PageChevron />
        </RowButton>
      ))}
    </Page>
  );
}
