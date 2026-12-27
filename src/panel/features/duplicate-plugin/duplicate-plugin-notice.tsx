import { useEffect, useState } from "react";

import type { PluginInstallCheck } from "../../../core/shared/panel/plugin-installs.ts";
import {
  useController,
  useSnapshot,
} from "../../app/state/controller-context.tsx";
import { Button } from "../../shared/components/button/button.tsx";
import { Presence } from "../../shared/components/motion/presence.tsx";
import { Notice } from "../../shared/components/notice/notice.tsx";
import {
  saveStrings,
  storedStrings,
} from "../../shared/utils/stored-strings.ts";

const storageKey = "dw_dismissed_app_notices";
const migration = "legacy-data";

const guideUrl =
  "https://github.com/shemarlindie/subagent-platform/blob/main/MIGRATING.md";

/** The duplicate install warning takes priority over the migration reminder. */
export function DuplicatePluginNotice() {
  const controller = useController();
  const connected = useSnapshot((state) => state.connected);
  const [check, setCheck] = useState<PluginInstallCheck>();

  const [dismissed, setDismissed] = useState(() =>
    storedStrings(storageKey).has(migration),
  );

  const dismiss = () => {
    setDismissed(true);
    saveStrings(storageKey, storedStrings(storageKey).add(migration));
  };

  useEffect(() => {
    if (!connected) return;

    controller
      .tool<PluginInstallCheck>("app_check_plugin_installs")
      .then(setCheck)
      // A failed check shows no warning.
      .catch(() => undefined);
  }, [connected, controller]);

  /** Opens the guide outside the panel, through the host when it can. */
  const openGuide = () => {
    const section = check?.duplicate
      ? "switch-plugins"
      : "migrate-your-data-folder";

    const url = `${guideUrl}#${section}`;
    const openLink = controller.transport.openLink?.bind(controller.transport);

    if (openLink) {
      controller.run(() => openLink(url));
    } else {
      window.open(url, "_blank", "noreferrer");
    }
  };

  const show = check?.duplicate || (check?.legacyData && !dismissed);

  return (
    <Presence show={!!show}>
      <div className="worker-readiness" role="status">
        {check?.duplicate ? (
          <Notice
            tone="warning"
            heading="Both versions of this plugin are installed"
            message="Make sure Subagent Platform for Codex is enabled, then uninstall Subagent Extension for Codex. Your tasks and settings carry over."
            actions={
              <Button variant="primary" onClick={openGuide}>
                How to uninstall the old plugin
              </Button>
            }
          />
        ) : (
          <Notice
            tone="info"
            heading="Your data folder is changing"
            message="A future update will stop checking the old folder by default. Migrate your tasks, settings and worktrees before updating."
            actions={
              <>
                <Button variant="text" onClick={dismiss}>
                  Dismiss
                </Button>
                <Button variant="primary" onClick={openGuide}>
                  How to migrate
                </Button>
              </>
            }
          />
        )}
      </div>
    </Presence>
  );
}
