import { useRef, useState } from "react";

import { ApprovalSettingsDialog } from "./approval-settings-dialog.tsx";
import type { ProjectSetting } from "./approval-settings.ts";
import { CheckoutPicker } from "./checkout-picker.tsx";
import { FolderTrustDialog } from "./folder-trust-dialog.tsx";

interface Target {
  provider: ProjectSetting["provider"];
  repository?: string;
}

/** Settings opens a picker. Details and Manage projects already identify the checkout. */
export function useProjectSettingsDialog(repository?: string) {
  const trigger = useRef<HTMLButtonElement>(null);
  const [target, setTarget] = useState<Target>();

  const open = (provider: Target["provider"]) =>
    setTarget({ provider, repository });

  if (!target) return { trigger, open, dialog: null };

  const navigation = {
    onClose: () => setTarget(undefined),
    restoreFocus: () => trigger.current,
    choose: (path: string) => setTarget({ ...target, repository: path }),
  };

  let dialog;

  if (target.provider === "claude") {
    dialog = (
      <ApprovalSettingsDialog {...navigation} repository={target.repository} />
    );
  } else if (target.repository) {
    dialog = (
      <FolderTrustDialog {...navigation} repository={target.repository} />
    );
  } else {
    dialog = <CheckoutPicker {...navigation} provider="codex" />;
  }

  return { trigger, open, dialog };
}
