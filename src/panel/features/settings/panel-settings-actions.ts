import type { PanelSettings } from "../../../core/shared/settings/settings-schema.ts";
import type {
  SettingsDocument,
  SettingsPageDialog,
  Snapshot,
} from "../../app/state/types.ts";
import { errorMessage } from "../../shared/utils/error-message.ts";

interface SettingsContext {
  snapshot(): Snapshot;
  closed(): boolean;
  patch(patch: Partial<Snapshot>): void;
  tool<T>(name: string, args?: Record<string, unknown>): Promise<T>;
}

interface PanelSettingsActionsContext extends SettingsContext {
  invalidateViews(): void;
  refresh(): void;
}

type PendingSetting = {
  confirmed: boolean;
  last: Promise<void>;
};

const readSettings = (context: SettingsContext) =>
  context.tool<SettingsDocument>("app_get_settings", { catalog: "display" });

/**
 * Rereads an open Settings page's warnings. The page keeps the values it opened
 * with, so a setting changed elsewhere doesn't look like the user's edit.
 */
export async function reloadSettings(context: SettingsContext) {
  const { dialog, catalogRevision, folderTrustRevision } = context.snapshot();
  if (dialog?.kind !== "settings" || !dialog.settings) return;

  const settings = await readSettings(context);

  const state = context.snapshot();

  if (
    !context.closed() &&
    state.dialog === dialog &&
    state.catalogRevision === catalogRevision &&
    state.folderTrustRevision === folderTrustRevision
  ) {
    const { values } = dialog.settings;
    context.patch({ dialog: { ...dialog, settings: { ...settings, values } } });
  }
}

/** Loads the Settings page and saves panel controls changed outside it. */
export class PanelSettingsActions {
  private request = 0;
  private readonly pending = new Map<keyof PanelSettings, PendingSetting>();

  constructor(private context: PanelSettingsActionsContext) {}

  /** Read the settings for this opening. A close or retry retires the previous read. */
  async open() {
    const { context } = this;
    const request = ++this.request;
    const { catalogRevision, folderTrustRevision } = context.snapshot();

    const dialog: SettingsPageDialog = {
      kind: "settings",
      request,
      scope: context.snapshot().scopeVersion,
      status: "loading",
    };

    context.patch({ dialog, formError: "" });
    let result: Pick<SettingsPageDialog, "status" | "settings" | "error">;

    try {
      const settings = await readSettings(context);

      if (!Array.isArray(settings.sections)) {
        throw new Error(
          "Settings are unavailable in this preview or service version.",
        );
      }

      result = { status: "ready", settings };
    } catch (error) {
      result = {
        status: "error",
        error: errorMessage(error) || "Settings could not be loaded.",
      };
    }

    const state = context.snapshot();

    if (
      !context.closed() &&
      state.dialog?.kind === "settings" &&
      state.dialog.request === request
    ) {
      context.patch({
        dialog: { ...dialog, ...result, scope: state.scopeVersion },
        ...(result.status === "ready" && { formError: "" }),
      });

      if (
        catalogRevision !== state.catalogRevision ||
        folderTrustRevision !== state.folderTrustRevision
      ) {
        await reloadSettings(context).catch(() => undefined);
      }
    }
  }

  /** Keeps pending choices visible and remembers the service values for rollback. */
  settle(settings: PanelSettings) {
    if (!this.pending.size) return settings;
    const shown = { ...settings };
    const { panelSettings } = this.context.snapshot();

    for (const [key, change] of this.pending) {
      change.confirmed = settings[key];
      shown[key] = panelSettings[key];
    }

    return shown;
  }

  /** Shows each choice immediately and saves changes to the same key in order. */
  set(key: keyof PanelSettings, value: boolean) {
    const { context } = this;

    const change = this.pending.get(key) ?? {
      confirmed: context.snapshot().panelSettings[key],
      last: Promise.resolve(),
    };

    const save = change.last.then(async () => {
      if (context.closed()) return;
      let failure: string | undefined;

      try {
        const { values } = await context.tool<Pick<SettingsDocument, "values">>(
          "update_settings",
          { set: { panel: { [key]: value } } },
        );

        change.confirmed = values.panel[key];
      } catch (error) {
        failure = `The setting could not be saved: ${errorMessage(error)}`;
      }

      if (context.closed()) return;
      // A view requested before this save settled can still carry the old value.
      context.invalidateViews();
      if (change.last !== save) return;

      this.pending.delete(key);
      this.show(key, change.confirmed, failure);
      if (failure) context.refresh();
    });

    change.last = save;
    this.pending.set(key, change);
    this.show(key, value);

    return save;
  }

  private show(
    key: keyof PanelSettings,
    value: boolean,
    actionFailure?: string,
  ) {
    this.context.patch({
      panelSettings: { ...this.context.snapshot().panelSettings, [key]: value },
      ...(actionFailure && { actionFailure }),
    });
  }
}
