import type { StructuredPatchHunk as Hunk } from "diff";

import type { ProviderAbout } from "../../../shared/about/types.ts";
import type {
  EventEmitter,
  OpaqueEventEmitter,
} from "../../../shared/events/event-types.ts";
import type { ProviderMetadata } from "../../../shared/providers/metadata.ts";
import type { SessionOptionKey } from "../../../shared/providers/options.ts";
import type { PlanUsage } from "../../../shared/providers/plan-usage.ts";
import type {
  Capabilities,
  ModelChoice,
  ProviderCommand,
  ProviderPolicy,
  ProviderReadiness,
  SandboxSetupStatus,
  SessionDeletionStatus,
} from "../../../shared/providers/types.ts";
import type { SharedSettings } from "../../../shared/settings/settings-schema.ts";
import type {
  ApprovalDecider,
  InputAuthority,
  InputPresentation,
  Task,
  TurnTokens,
} from "../../../shared/tasks/model.ts";
import type { PlanStep } from "../../../shared/tasks/plan-contract.ts";
import type { WrapUp } from "../../../shared/tasks/wrap-up-contract.ts";
import type { CheckOptions } from "./cached-read.ts";
import type { ProviderFolderTrust } from "./folder-trust.ts";
import type { ProviderProjectSettings } from "./project-settings.ts";
import type { ProviderTaskPolicy } from "./task-policy.ts";

/** A message sent into a running turn. */
export interface Steer {
  id: string;
  text: string;
}

export interface FileEdit {
  path: string;
  hunks: Hunk[];
  created?: true;
  deleted?: true;
  source: "tool" | "command";
}

export interface RunContext {
  /** Name of the lone command selected for a continuing session. */
  command?: string;
  /** Commits the provider's execution identity before native dispatch. */
  execution?: {
    submissionId?: string;
    closeSteers(): void;
    /** True if this steer can be submitted, false if it was previously attempted. */
    submitting(id: string): boolean;
    rejected(id: string): void;
    /** Publish the successful root once while descendants retain this execution. */
    publishRoot(output: TurnOutput, completedAt: number): void;
    /** Starts a turn for the next queued message and returns it with its submission ID. */
    nextRoot(): Promise<
      | { submissionId: string; submission: { text: string; command?: string } }
      | undefined
    >;
    terminal(completedAt: number | undefined): void;
  };
  /** Pass the originating turn when a child edit arrives after a follow-up. */
  fileChanged(edit: FileEdit, turn?: number): void;
  /** Reports an edit whose diff could not be captured. */
  editUnrecorded(
    path?: string,
    source?: FileEdit["source"],
    turn?: number,
  ): void;
  task: Task;
  /**
   * The real path of the task's data folder, which exists when the turn
   * starts. The worker reads its attachments and visuals there.
   */
  taskFolder: string;
  /**
   * The real path of the task's attachment folder, inside `taskFolder`, which
   * the worker must not change. It exists once the task has an attachment.
   */
  attachments: string;
  /** Aborted to interrupt the turn, which then ends as interrupted. */
  signal: AbortSignal;
  /**
   * Registers where steers go while the turn runs. Control sends each one
   * there, including any sent before the provider registered; the sink
   * returns false when the turn can't take it any more, as it ends.
   */
  acceptSteers(sink: (steer: Steer) => boolean): void;
  /** Reports that the worker has the turn's prompt, so a restart won't send it again. */
  promptSent(): void;
  /** Reports that the turn ended without sending its prompt, so the next one sends it. */
  promptHeld(): void;
  /** Reports that the turn took a steer. One it never takes is left over. */
  steerTaken(id: string): void;
  /**
   * Saves the worker's plan on the task and records it. `changed` lists the
   * steps whose status changed when the contents match the previous plan's.
   * An empty list clears the plan.
   */
  planUpdated(steps: PlanStep[], changed?: number[]): void;
  /**
   * The real paths of the task's visual folders, which exist when the turn
   * starts. The worker writes visuals to `staging`, and only the service
   * writes `published`.
   */
  visuals: { staging: string; published: string };
  /**
   * Shows the HTML, SVG, PNG or JPEG file at `path` in `visuals.staging` in
   * Chat, and returns the visual's number. With `replaces`, the new version
   * takes that visual's place and number. Throws a `ReportingInputError`
   * stating the problem.
   */
  visualShown(title: string, path: string, replaces?: number): number;
  /**
   * Shows a file the provider saved outside `visuals.staging`, such as a
   * generated image, as a new visual. See `visualShown`.
   */
  fileShown(title: string, path: string): number;
  /**
   * Holds the worker's wrap-up for the turn's reply and checks off the plan.
   * A later call replaces it, and a steer taken after it drops it. Throws for
   * a wrap-up that breaks the field rules.
   */
  wrappedUp(wrapUp: WrapUp): void;
  /**
   * Streams text as the worker writes a message, before the message itself
   * is emitted. Deltas aren't stored.
   */
  delta(messageId: string, text: string): void;
  /** Emits a known project event while retaining provider-specific typed fields. */
  emit: EventEmitter;
  /** Explicit escape path for provider-owned or future event names. */
  emitOpaque: OpaqueEventEmitter;
  session: (id: string, stateRef?: string) => void;
  /**
   * Records all the tokens a turn has used so far, replacing its earlier
   * count. Pass the originating turn when a child finishes after a follow-up.
   */
  tokensUsed(tokens: TurnTokens, turn?: number): void;
  /**
   * Stores a value the session reports under `provider_options.<id>.<key>`,
   * replacing the earlier one.
   */
  sessionOption(
    key: SessionOptionKey,
    value: Record<string, unknown> | undefined,
  ): void;
  input: (
    tool: string,
    input: Record<string, unknown>,
    signal?: AbortSignal,
    presentation?: InputPresentation,
    /** Who must answer, when the provider requires it. */
    requiredDecider?: ApprovalDecider,
  ) => Promise<{
    approved: boolean;
    input?: Record<string, unknown>;
    message?: string;
    /** Who answered. Absent when the task's approval policy decided. */
    authority?: InputAuthority;
  }>;
}

/** What a successful turn returns: the worker's reply, in plain text or Markdown. */
export interface TurnOutput {
  reply: string;
  /** The reply is what a command such as /compact printed. */
  commandOutput?: true;
}

/** Why a provider's last read gave no plan usage. */
export type PlanUsageGap = "signed_out" | "no_limits" | "unavailable";

export interface PlanUsageReader {
  /**
   * The last value read: undefined before the first read, null when no plan
   * limits apply. An old value starts a read.
   */
  current(): PlanUsage | null | undefined;
  /**
   * Reads for a user, more often than `current` would. Callers share a running
   * read. Resolves with usage that has windows, or why there is none.
   */
  refreshNow(): Promise<PlanUsage | PlanUsageGap>;
  /** Notifies the panel when the displayed quota may have changed. */
  watch(listener: () => void): void;
}

/** Why an account has no activity to read. */
export type AccountActivityGap = "signed_out" | "unavailable";

/** The tokens an account used on one date, as the provider dates it. */
export interface AccountDay {
  date: string;
  tokens: number;
}

/** Sets up the provider's command sandbox. Only the user may start it. */
export interface ProviderSandboxSetup {
  /** Starts one of the metadata's `sandboxSetup` options, or keeps the running setup. */
  start(option: string): void;
  /** Resolves when the setup ends, or after `ms` while it still runs. */
  wait(ms: number): Promise<SandboxSetupStatus>;
}

type ModelRead<T> = (
  settings?: SharedSettings,
  repository?: string,
  refresh?: boolean,
) => Promise<T>;

export interface Provider {
  id: string;
  capabilities: Capabilities;
  metadata?: ProviderMetadata;
  about?(refresh: boolean): Promise<ProviderAbout>;
  folderTrust?: ProviderFolderTrust;
  projectSettings?: ProviderProjectSettings;
  sandboxSetup?: ProviderSandboxSetup;
  taskPolicy: ProviderTaskPolicy;
  /**
   * Checks the local runtime the provider launches and that it has a sign-in.
   * Rejected credentials and network failures surface later.
   */
  readiness?(
    options?: CheckOptions,
    repository?: string,
    settings?: SharedSettings,
  ): Promise<ProviderReadiness>;
  /** Updates `metadata` with what a ready worker supports now. Reuses a recent check unless `refresh`. */
  updateMetadata?(refresh: boolean): Promise<void>;
  /**
   * The models a session offers. `repository` is an approved project folder
   * whose own settings apply. Without one, settings outside any project do.
   */
  models?: ModelRead<ModelChoice[]>;
  /** Paginated providers can return suggestions even if a page failed. */
  modelCatalog?: ModelRead<{ models: ModelChoice[]; partial: boolean }>;
  /** The models a task's next turn is offered, under the settings the task started with. */
  taskModels?(task: Task): Promise<ModelChoice[]>;
  /** Return undefined for no reported limits. Reject a failed read so it cannot clear known limits. */
  policy?(
    settings?: SharedSettings,
    repository?: string,
  ): Promise<ProviderPolicy | undefined>;
  /** The task’s slash commands, for suggestions and send checks. Providers can cache them. */
  commands?(task: Task): Promise<ProviderCommand[]>;
  /** The signed-in account's plan usage. */
  planUsage?: PlanUsageReader;
  /** The days the signed-in account used tokens, in any app, or why there are none. */
  accountActivity?: () => Promise<AccountDay[] | AccountActivityGap>;
  /**
   * The worker can keep running after its root reply, such as for child
   * agents, and confirms each prompt and steer it receives. Each turn gets
   * `RunContext.execution`. The provider's sessions belong to this service's
   * data directory, and a later turn resumes one only after verifying it.
   */
  retainsExecution?: true;
  run(context: RunContext, prompt: string): Promise<TurnOutput>;
  /** Deletes the provider-side session a task ran in; one already gone is not an error. */
  deleteSession?(task: Task, expectedVersion?: string): Promise<void>;
  /** A native whole-tree delete requires a stopped execution and explicit tree consent. */
  sessionDeletionScope?: "tree";
  /** Checks whether this task's provider session has a known cleanup location. */
  sessionDeletionStatus?(task: Task): Promise<SessionDeletionStatus>;
  /** Archives or unarchives the provider-side session a task ran in. */
  setSessionArchived?(task: Task, archived: boolean): Promise<void>;
  close?(): Promise<void>;
}
