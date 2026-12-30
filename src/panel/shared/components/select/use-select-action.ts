import { useRef } from "react";

import type { IconName } from "../icons/icons.tsx";

/** A command listed after a select's options, such as "Add project…". */
export type SelectAction = {
  label: string;
  icon?: IconName;
  onSelect: () => void;
};

/** The list value that stands for a `SelectAction`. No option may use it. */
export const SELECT_ACTION_VALUE = "\u0000action";

/** Wait for the menu to return focus so a dialog opened by the action can restore it. */
export function useSelectAction(
  onValueChange: (value: string) => void,
  action?: SelectAction,
) {
  const chosen = useRef(false);

  return {
    onValueChange: (value: string | null) => {
      if (value === SELECT_ACTION_VALUE) chosen.current = true;
      else onValueChange(value ?? "");
    },
    onOpenChangeComplete: (open: boolean) => {
      if (open || !chosen.current) return;
      chosen.current = false;
      action?.onSelect();
    },
  };
}
