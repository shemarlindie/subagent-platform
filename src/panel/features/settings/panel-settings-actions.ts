import type { PanelSettings } from "../../../core/shared/settings/settings-schema.ts";
import type {
  SettingsDocument,
  SettingsPageDialog,
  Snapshot,
} from "../../app/state/types.ts";
import { errorMessage } from "../../shared/utils/error-message.ts";

interface PanelSettingsActionsContext {
  snapshot(): Snapshot;
  closed(): boolean;
  patch(patch: Partial<Snapshot>): void;
  tool<T>(name: string, args?: Record<string, unknown>): Promise<T>;
}

/**
 * Rereads an open Settings page's warnings. The page keeps the values it opened
 * with, so a setting changed elsewhere doesn't look like the user's edit.
 */
export async function reloadSettings(context: PanelSettingsActionsContext) {
  const { dialog } = context.snapshot();
  if (dialog?.kind !== "settings" || !dialog.settings) return;
  const settings = await context.tool<SettingsDocument>("get_settings");

  if (!context.closed() && context.snapshot().dialog === dialog) {
    const { values } = dialog.settings;
    context.patch({ dialog: { ...dialog, settings: { ...settings, values } } });
  }
}

/** Loads the Settings page and saves panel controls changed outside it. */
export class PanelSettingsActions {
  private request = 0;
  constructor(private context: PanelSettingsActionsContext) {}

  /** Read the settings for this opening. A close or retry retires the previous read. */
  async open() {
    const { context } = this;
    const request = ++this.request;

    const dialog: SettingsPageDialog = {
      kind: "settings",
      request,
      scope: context.snapshot().scopeVersion,
      status: "loading",
    };

    context.patch({ dialog, formError: "" });
    let result: Pick<SettingsPageDialog, "status" | "settings" | "error">;

    try {
      const settings = await context.tool<SettingsDocument>("get_settings");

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
    }
  }

  /** Shows the value at once, then saves it on the service. */
  async set<K extends keyof PanelSettings>(key: K, value: PanelSettings[K]) {
    const previous = this.context.snapshot().panelSettings[key];

    const show = (next: PanelSettings[K]) =>
      this.context.patch({
        panelSettings: {
          ...this.context.snapshot().panelSettings,
          [key]: next,
        },
      });

    show(value);

    try {
      await this.context.tool("update_settings", {
        set: { panel: { [key]: value } },
      });
    } catch (error) {
      if (this.context.closed()) return;

      // Restore the saved value unless a later change replaced it.
      if (this.context.snapshot().panelSettings[key] === value) show(previous);

      this.context.patch({
        actionFailure: `The setting could not be saved: ${errorMessage(error)}`,
      });
    }
  }
}
