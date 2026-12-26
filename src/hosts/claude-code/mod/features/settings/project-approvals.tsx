import type {
  ApprovalTurn,
  ApprovalView,
} from "../../../../../core/shared/projects/project-approval.ts";
import {
  approvalsTitle,
  approvalTitle,
  revokeHelp,
  revokeSetting,
  serverHelp,
  serverSetting,
  serverStatus,
  stopHelp,
} from "../../../../../panel/features/projects/approval-settings.ts";
import { projectScopeName } from "../../../../../panel/features/projects/selectors.ts";
import { Page } from "../../layout/page.tsx";
import { Action } from "../../ui/action.tsx";
import { Actions } from "../../ui/actions.tsx";
import { Box, Text } from "../../ui/elements.ts";
import { Empty, Failure, Help, Loading } from "../../ui/feedback.tsx";
import { NavRow } from "../../ui/nav-row.tsx";
import { Notice } from "../../ui/notice.tsx";
import { Switch } from "../../ui/switch.tsx";
import { view } from "../../ui/view.ts";
import { CheckoutRow } from "../projects/checkout-row.tsx";
import { DiscardPrompt } from "./discard-prompt.tsx";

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
  const confirm = key + ":confirm";
  const prompt = local.get<"revoke" | "discard">(confirm);
  const cancel = () => local.clear(confirm);
  const checked = paused ? servers : local.get(key, servers);
  const busy = local.get(BUSY, false);
  const disabled = busy || !state.connected;

  const save = async (value: boolean | null) => {
    local.set(BUSY, true);

    try {
      const turns = await controller.projects.saveApproval(
        approval,
        value,
        local.get(ACTIVE, []),
      );

      local.hold(ACTIVE, turns);

      host.notify(value === null ? "Approval revoked" : "Server choice saved");

      back();
    } finally {
      local.forget(READ);
      local.set(BUSY, false);
    }
  };

  return (
    <Page
      title={projectScopeName(repository, state.projects)}
      subtitle="Claude approval"
      actions={
        !prompt && (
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
        )
      }
      backLabel={approvalsTitle}
      backDisabled={busy}
      onBack={() => {
        if (prompt) cancel();
        else if (servers !== checked) local.set(confirm, "discard");
        else back();
      }}
    >
      <Text mono>{repository}</Text>
      {prompt === "discard" && (
        <DiscardPrompt discard={back} keepEditing={cancel} />
      )}
      {prompt === "revoke" && (
        <Notice tone="warning" heading={revokeSetting + "?"}>
          <Help>{revokeHelp}</Help>
          <Actions>
            <Action
              id="cancel-revoke"
              label="Cancel"
              disabled={busy}
              onPress={cancel}
            />
            <Action
              id="confirm-revoke"
              label="Revoke"
              disabled={disabled}
              onPress={() => save(null)}
            />
          </Actions>
        </Notice>
      )}
      {!prompt && (
        <Switch
          id="project-mcp"
          label={serverSetting}
          checked={checked}
          help={serverHelp(paused)}
          disabled={!!paused || disabled}
          onChange={(value) => local.set(key, value)}
        />
      )}
      {!prompt && (
        <NavRow
          flush
          id="revoke-approval"
          label={revokeSetting}
          subtitle="End access to settings and MCP servers."
          disabled={disabled}
          onPress={() => local.set(confirm, "revoke")}
        />
      )}
    </Page>
  );
}

/** Editing an approval never edits the surrounding provider form. */
export function ProjectApprovals() {
  const { local, controller, state } = view();
  const path = local.get<string>(PAGE);
  if (path === undefined) return null;

  const {
    value: list,
    loading,
    error,
  } = local.load(READ + ":" + state.folderTrustRevision, () =>
    controller.projects.approvals(),
  );

  const selected = path && list?.find((row) => row.repository === path);
  const active = local.get<ApprovalTurn[]>(ACTIVE, []);

  const back = () => {
    local.forget(EDIT);
    local.navigate(PAGE, "");
  };

  if (selected) return <Checkout approval={selected} back={back} />;

  return (
    <Page
      title={path ? approvalTitle : approvalsTitle}
      backLabel={path ? approvalsTitle : "Providers"}
      backDisabled={local.get(BUSY, false)}
      onBack={path ? back : () => local.clear(PAGE)}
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
      {list && path && <Empty>No saved approval for {path}.</Empty>}
      {list && !path && !list.length && <Empty>No approved checkouts.</Empty>}
      {!path &&
        list?.map((row, index) => (
          <CheckoutRow
            id={`approval-${index}`}
            repository={row.repository}
            status={serverStatus(row)}
            disabled={local.get(BUSY, false)}
            onPress={() => local.navigate(PAGE, row.repository)}
          />
        ))}
    </Page>
  );
}
