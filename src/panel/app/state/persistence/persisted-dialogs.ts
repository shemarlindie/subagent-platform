import type {
  DialogState,
  PersistedDialog,
  PersistedDialogDraft,
  PersistedUiState,
  Snapshot,
  Task,
} from "../types.ts";
import {
  canPersistDialog,
  persistDialog,
  sameDialogReference,
} from "./dialog-persistence.ts";
import { restoreDialog } from "./dialog-restoration.ts";

interface PersistedDialogsContext {
  snapshot(): Snapshot;
  closed(): boolean;
  /** Saves the view state now. */
  save(): void;
  show(dialog: DialogState): void;
  openSettings(): void;
  openDelegate(repository?: string, revision?: string): void;
}

/** What forms may change: drafts, not the dialog stack the controller owns. */
export type DialogDrafts = Pick<
  PersistedDialogs,
  | "draft"
  | "saveDraft"
  | "saveField"
  | "lastSettingsSection"
  | "saveSettingsSection"
>;

type SavedDialogs = Pick<
  PersistedUiState,
  "dialogs" | "dialogChat" | "lastSettingsSection"
>;

/**
 * Identifies a chat, or `-` for all chats, in saved state without saving its
 * ID. A collision would only reopen a dialog in another chat.
 */
export function chatDigest(conversation?: string) {
  if (!conversation) return "-";
  // 32-bit FNV-1a
  let hash = 0x811c9dc5;

  for (const char of conversation) {
    hash ^= char.codePointAt(0) ?? 0;
    hash = Math.imul(hash, 0x01000193);
  }

  return (hash >>> 0).toString(36);
}

/**
 * The dialogs the panel reopens after a reload, oldest first, with their
 * unsent drafts. The last one is the open dialog. Restoring one reads fresh
 * server data, and a dialog whose subject is gone is dropped for the one below.
 * Where panels for several chats share the saved stack, its adapter records
 * the chat, and a panel ignores a stack opened in another chat.
 */
export class PersistedDialogs {
  private dialogs: PersistedDialog[];
  /** The chat the reloaded stack came from, until the panel checks it. */
  private savedChat?: string;
  private settingsSection?: string;

  constructor(
    private context: PersistedDialogsContext,
    saved: SavedDialogs = {},
  ) {
    this.dialogs = saved.dialogs?.slice() ?? [];
    if (this.dialogs.length) this.savedChat = saved.dialogChat;

    this.settingsSection = saved.lastSettingsSection;
  }

  /** Check the saved chat before opening or restoring a dialog. */
  confirmScope() {
    if (this.savedChat === undefined) return;
    const { conversation, scopeKnown } = this.context.snapshot();
    if (!scopeKnown) return;
    if (this.savedChat !== chatDigest(conversation)) this.dialogs = [];
    this.savedChat = undefined;
  }

  reopenable() {
    return this.savedChat === undefined ? this.dialogs.at(-1) : undefined;
  }

  /** What the view state saves for dialogs. */
  saved(): SavedDialogs {
    const { conversation } = this.context.snapshot();

    return {
      ...(this.settingsSection
        ? { lastSettingsSection: this.settingsSection }
        : {}),
      ...(this.reopenable()
        ? { dialogs: [...this.dialogs], dialogChat: chatDigest(conversation) }
        : {}),
    };
  }

  /**
   * Records a newly shown dialog. The same dialog, or a loading dialog
   * finishing, replaces the latest entry and keeps its draft; any other
   * starts a new stack.
   */
  shown(previous: DialogState | undefined, dialog: DialogState) {
    if (!canPersistDialog(dialog)) {
      this.dialogs = [];

      return;
    }

    this.confirmScope();
    const descriptor = persistDialog(dialog);
    const latest = this.reopenable();
    this.savedChat = undefined;

    // The same opening may learn its repository after the draft was seeded.
    const sameDelegate =
      previous?.kind === "delegate" &&
      dialog.kind === "delegate" &&
      previous.request === dialog.request;

    if (sameDialogReference(latest, descriptor) || sameDelegate) {
      this.dialogs[this.dialogs.length - 1] = {
        ...descriptor,
        ...(latest?.draft ? { draft: latest.draft } : {}),
      };
    } else {
      this.dialogs = [descriptor];
    }
  }

  seed(dialog: DialogState, draft: PersistedDialogDraft) {
    if (canPersistDialog(dialog)) {
      this.savedChat = undefined;
      this.dialogs = [{ ...persistDialog(dialog), draft }];
    }
  }

  /** Forgets the open dialog. */
  pop() {
    this.dialogs.pop();
  }

  clear() {
    this.dialogs = [];
  }

  draft(kind: PersistedDialog["kind"]) {
    const dialog = this.reopenable();

    return dialog?.kind === kind ? dialog.draft : undefined;
  }

  lastSettingsSection() {
    return this.settingsSection ?? "task";
  }

  saveSettingsSection(section: string) {
    this.settingsSection = section;
    this.context.save();
  }

  saveDraft(kind: PersistedDialog["kind"], draft: PersistedDialogDraft) {
    const activeDialog = this.context.snapshot().dialog;
    if (activeDialog?.kind !== kind || this.context.closed()) return;
    const descriptor = this.reopenable() ?? persistDialog(activeDialog);
    if (descriptor.kind !== kind) return;
    if (!this.dialogs.length) this.dialogs.push(descriptor);

    this.dialogs[this.dialogs.length - 1] = {
      ...descriptor,
      draft: { ...descriptor.draft, ...draft },
    };

    this.context.save();
  }

  saveField(kind: PersistedDialog["kind"], name: string, value: unknown) {
    this.saveDraft(kind, { [name]: value });
  }

  /** Settings and Advanced task can reopen before the first task list arrives. */
  restore(scope: number, tasks?: Task[]) {
    let saved = this.reopenable();

    while (
      saved &&
      !this.context.closed() &&
      scope === this.context.snapshot().scopeVersion &&
      !this.context.snapshot().dialog
    ) {
      if (saved.kind === "settings") {
        this.context.openSettings();

        return;
      }

      if (saved.kind === "delegate") {
        this.context.openDelegate(saved.repository, saved.revision);

        return;
      }

      if (!tasks) return;

      const dialog = restoreDialog(
        saved,
        tasks,
        scope,
        this.context.snapshot(),
      );

      if (dialog) {
        this.context.show(dialog);

        return;
      }

      this.dialogs.pop();
      this.context.save();
      saved = this.reopenable();
    }
  }
}
