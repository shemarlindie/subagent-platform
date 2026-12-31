import {
  archiveSession,
  query,
  unarchiveSession,
  type SDKMessage,
  type SDKPartialAssistantMessage,
} from "@anthropic-ai/claude-agent-sdk";

import { providerAbout } from "../../../../core/service/features/providers/about.ts";
import type { CheckOptions } from "../../../../core/service/features/providers/cached-read.ts";
import { signedOutReadiness } from "../../../../core/service/features/providers/signed-out.ts";
import {
  type Provider,
  type RunContext,
  type TurnOutput,
} from "../../../../core/service/features/providers/types.ts";
import * as logger from "../../../../core/service/platform/logging/logger.ts";
import type { ProviderMetadata } from "../../../../core/shared/providers/metadata.ts";
import { type ProviderReadiness } from "../../../../core/shared/providers/types.ts";
import type { SharedSettings } from "../../../../core/shared/settings/settings-schema.ts";
import type { Task } from "../../../../core/shared/tasks/model.ts";
import { claudeCapabilities, claudeMetadata } from "../../shared/metadata.ts";
import { claudeSettingsSchema } from "../../shared/settings.ts";
import { readClaudeTaskOptions } from "../../shared/task-options.ts";
import { ClaudeCli, claudeCliSupport } from "../configuration/executable.ts";
import { claudeProjectSettings } from "../configuration/project-settings.ts";
import { cachedSignInEnd } from "../configuration/sign-in.ts";
import { claudeTaskPolicy } from "../configuration/task-policy.ts";
import { claudeUpgradeInfo } from "../configuration/upgrade.ts";
import {
  claudeMessageNormalizer,
  type ClaudeMeasurements,
} from "../events/normalize.ts";
import { claudeResult } from "./claude-result.ts";
import { ClaudeCommands } from "./command-discovery.ts";
import { contextUsageRecorder } from "./context-usage.ts";
import { ClaudeDiscoveries } from "./discoveries.ts";
import { recordEffectiveSettings } from "./effective-settings.ts";
import { recordFastMode } from "./fast-mode-state.ts";
import { ClaudePlanUsage } from "./plan-usage.ts";
import { recordPromptCache } from "./prompt-cache.ts";
import { ClaudeSandboxCheck } from "./sandbox-check.ts";
import {
  claudeSessionDeletionStatus,
  deleteClaudeSession,
  sessionPaths,
  sessionRecorder,
} from "./session-cleanup.ts";
import {
  ClaudeTurnInput,
  type ClaudeFrame,
  type ClaudeQuery,
} from "./turn-input.ts";
import { claudeTurnOptions } from "./turn-options.ts";
import { turnTokens } from "./turn-tokens.ts";

const usesSettings = (settings?: SharedSettings) =>
  claudeSettingsSchema.parse(settings?.providers.claude).claude_code_settings;

export class ClaudeAgentProvider implements Provider {
  id = "claude";
  taskPolicy = claudeTaskPolicy;
  projectSettings = {
    independentModels: (settings: SharedSettings) => !usesSettings(settings),
    ...claudeProjectSettings(() => {
      this.discoveries.clear();
      this.commandLists.clear();
    }),
    watchAccount: (changed: (repository?: string) => void) => {
      this.discoveries.accountChanged = changed;
    },
    installation: (refresh: boolean) => this.cli.status({ refresh }),
  };

  metadata: ProviderMetadata = claudeMetadata;
  capabilities = { ...claudeCapabilities };

  private discoveries: ClaudeDiscoveries;
  private commandLists: ClaudeCommands;
  private sandbox: ClaudeSandboxCheck;
  readonly planUsage: ClaudePlanUsage;

  constructor(
    private launch: typeof query = query,
    private cli: Pick<ClaudeCli, "status" | "executable"> = new ClaudeCli(),
    private fullEvents = false,
    private signInEnd = cachedSignInEnd(),
    workers?: string,
  ) {
    this.discoveries = new ClaudeDiscoveries(launch, cli, workers);
    this.commandLists = new ClaudeCommands(launch, cli);
    this.planUsage = new ClaudePlanUsage(launch, cli);
    this.sandbox = new ClaudeSandboxCheck(launch, cli);
  }

  async about(refresh: boolean) {
    const readiness = await this.readiness({ refresh });

    return providerAbout(
      {
        id: this.id,
        metadata: claudeMetadata,
        recommended: claudeCliSupport.paired,
        updateUrl: "https://code.claude.com/docs/en/setup#update-claude-code",
        upgrade: claudeUpgradeInfo,
      },
      readiness,
      refresh,
    );
  }

  /**
   * Checks the CLI and, in a project, that it has a sign-in or key. Without a
   * project it stays ready, as a project can supply the key.
   */
  async readiness(
    options: CheckOptions = {},
    repository?: string,
    settings?: SharedSettings,
  ): Promise<ProviderReadiness> {
    const status = await this.cli.status(options);
    const { executable: path } = status.details;
    if (!status.ready || !path) return status;

    const [signedOut, endsAt] = await Promise.all([
      repository &&
        this.discoveries
          .get(usesSettings(settings), repository, status)
          .then((discovery) => discovery.signedOut(options)),
      this.signInEnd(path, options),
    ]);

    if (signedOut) {
      return signedOutReadiness(status, claudeMetadata.signInCommand);
    }

    return endsAt ? { ...status, credential_expires_at: endsAt } : status;
  }

  async updateMetadata(refresh: boolean) {
    this.metadata = await this.sandbox.metadata(refresh);
  }

  async deleteSession(task: Task, expectedVersion?: string) {
    if (!task.session_id) return;

    await deleteClaudeSession(task, expectedVersion);
  }

  sessionDeletionStatus(task: Task) {
    return claudeSessionDeletionStatus(task);
  }

  /**
   * Sets or clears the session's archived mark, which `listSessions()`
   * reports. A later prompt in the session clears the mark.
   */
  async setSessionArchived(task: Task, archived: boolean) {
    const id = task.session_id;
    if (!id) return;

    // The SDK marks every transcript with the ID, so a copy in another
    // project folder, such as a linked worktree's, would change too.
    const paths = await sessionPaths(id);

    if (paths.length !== 1 || paths[0] !== task.session_state_ref) {
      throw new Error(
        `Claude session ${id} isn't only at its recorded location (${paths.length} found).`,
      );
    }

    await (archived ? archiveSession : unarchiveSession)(id);
  }

  async models(
    settings?: SharedSettings,
    repository?: string,
    refresh = false,
  ) {
    const discovery = await this.discoveries.get(
      usesSettings(settings),
      repository,
    );

    // In a project, the sign-in check before this already read them again.
    return discovery.models(refresh && !repository);
  }

  async taskModels(task: Task) {
    const { claude_code_settings } = readClaudeTaskOptions(task).claude_policy;
    const folder = task.repository;

    return (await this.discoveries.get(claude_code_settings, folder)).models();
  }

  async policy(settings?: SharedSettings, repository?: string) {
    return (
      await this.discoveries.get(usesSettings(settings), repository)
    ).policy();
  }

  commands(task: Task) {
    return this.commandLists.list(task);
  }

  async run(c: RunContext, prompt: string): Promise<TurnOutput> {
    const input = new ClaudeTurnInput(c);
    const launched = performance.now();
    let stream: ClaudeQuery;

    try {
      const options = await claudeTurnOptions(
        c,
        await this.cli.executable({ retryFailed: true }),
        input.abortController,
      );

      c.signal.throwIfAborted();
      stream = this.launch({ prompt: input.inbox, options }) as ClaudeQuery;
    } catch (error) {
      c.promptHeld();
      throw error;
    }

    const { record, recordPartial, settle } = turnMessages(
      c,
      stream,
      this.planUsage,
      this.fullEvents,
      launched,
    );

    let firstEvent = true;
    let output: TurnOutput | undefined;
    const session = sessionRecorder(c);
    const recordTokens = turnTokens(c);

    try {
      input.start(stream, prompt);

      const messages: AsyncIterable<ClaudeFrame> = stream;

      for await (const m of messages) {
        if (firstEvent) {
          firstEvent = false;

          logger.logEvent("info", "provider.first_event", {
            duration_ms: performance.now() - launched,
          });
        }

        if ("session_id" in m && m.session_id) await session(m.session_id);

        if (m.type === "command_lifecycle") {
          const tookSteer = input.update(m);
          if (tookSteer) output = undefined;
        } else if (m.type === "stream_event") {
          if (recordPartial(m)) await input.withdraw(stream);
        } else {
          if (m.type === "result") recordTokens(m);
          if (input.promptState === "queued" && successfulResult(m)) continue;
          output = (await record(m)) ?? output;
        }

        if (!output || input.waitingForSteer) continue;

        // Leaving the loop closes the query and fails pending measurements.
        await settle();
        // Waiting for exit to catch session_writes_lost costs about 0.7s per turn.
        break;
      }

      if (!output) throw new Error("Claude ended without a result");

      return output;
    } finally {
      input.close();
      stream.close();
      this.planUsage.refresh();
    }
  }
}

/** A stopped background command can report success before the resumed prompt starts. */
const successfulResult = (m: SDKMessage) =>
  m.type === "result" && m.subtype === "success" && !m.is_error;

/** Report one query's drafts, completed messages and session measurements. */
function turnMessages(
  c: RunContext,
  stream: ClaudeQuery,
  planUsage: ClaudePlanUsage,
  fullEvents: boolean,
  launched: number,
) {
  const contextUsage = contextUsageRecorder(c, stream);
  const normalize = claudeMessageNormalizer(fullEvents);
  let started = false;
  let localOutput: string | undefined;
  let missingModel: string | undefined;
  let messageId: string | undefined;
  let firstText = true;

  /** Stream only the main worker's drafts and report when steering ends. */
  function recordPartial({
    event,
    parent_tool_use_id,
  }: SDKPartialAssistantMessage) {
    if (parent_tool_use_id !== null) return false;

    if (event.type === "message_delta") {
      contextUsage.measure();
      const stop = event.delta.stop_reason;

      return !!stop && stop !== "tool_use" && stop !== "pause_turn";
    }

    if (event.type === "message_start") {
      messageId = event.message.id;
      recordPromptCache(c, "message_start", event.message.usage);
    } else if (
      event.type === "content_block_delta" &&
      event.delta.type === "text_delta" &&
      messageId
    ) {
      if (firstText && event.delta.text) {
        firstText = false;

        logger.logEvent("info", "provider.first_text", {
          duration_ms: performance.now() - launched,
        });
      }

      c.delta(messageId, event.delta.text);
    }

    return false;
  }

  async function record(m: SDKMessage): Promise<TurnOutput | undefined> {
    let measured: ClaudeMeasurements | undefined;

    if (m.type === "system" && m.subtype === "compact_boundary") {
      recordPromptCache(c, "compact_boundary");
      const usage = await contextUsage.measureNow();
      if (usage) measured = { context_tokens_after: usage.total_tokens };
    }

    if (m.type === "assistant" && !m.parent_tool_use_id) {
      missingModel =
        m.error === "model_not_found"
          ? (c.task.model ??
            (m.message.model === "<synthetic>"
              ? "The default model"
              : m.message.model))
          : undefined;
    }

    localOutput = normalize(c, m, measured) ?? localOutput;
    planUsage.fromMessage(m);
    recordFastMode(c, m);

    // A later init follows a steer and can reflect a mid-turn mode change.
    if (m.type === "system" && m.subtype === "init" && !started) {
      started = true;
      await recordEffectiveSettings(c, m, stream);
    }

    if (m.type !== "result") return;
    const reply = claudeResult(c, m, launched, missingModel);
    const printed = localOutput;
    localOutput = undefined;

    // A command such as /compact prints its output and gives an empty result.
    return !reply && printed !== undefined
      ? { reply: printed, commandOutput: true }
      : { reply };
  }

  return { recordPartial, record, settle: contextUsage.settle };
}
