import { useRef, useState } from "react";

import { useSnapshot } from "../../app/state/controller-context.tsx";
import { ApprovalSettingsDialog } from "./approval-settings-dialog.tsx";
import { folderTrustTitle, type ProjectSetting } from "./approval-settings.ts";
import { CheckoutPicker, type CheckoutNavigation } from "./checkout-picker.tsx";
import { FolderTrustDialog } from "./folder-trust-dialog.tsx";
import { canManageFolderTrust, projectDisplayName } from "./selectors.ts";

function FolderPicker(navigation: CheckoutNavigation) {
  const { projects, projectsLoaded } = useSnapshot([
    "projects",
    "projectsLoaded",
  ]);

  return (
    <CheckoutPicker
      {...navigation}
      title={folderTrustTitle}
      empty="No registered folders."
      items={
        projectsLoaded
          ? projects.filter(canManageFolderTrust).map((row) => ({
              name: projectDisplayName(row),
              repository: row.repository,
            }))
          : undefined
      }
    />
  );
}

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
      <FolderTrustDialog
        repository={target.repository}
        onClose={navigation.onClose}
        restoreFocus={navigation.restoreFocus}
      />
    );
  } else {
    dialog = <FolderPicker {...navigation} />;
  }

  return { trigger, open, dialog };
}
