import { useState } from "react";

/** Hold the first real list while open. Policy checks keep using live values. */
export function useMenuOptions<T>(options: T, stable?: boolean) {
  // A menu opened before its first suggestions arrive has no list to hold yet.
  const [opened, setOpened] = useState<T | null>();
  const snapshot = stable ? options : null;
  if (opened === null && stable) setOpened(options);

  return {
    open: opened !== undefined,
    options: opened ?? options,
    onOpenChange: (open: boolean) => {
      if (stable !== undefined) setOpened(open ? snapshot : undefined);
    },
  };
}
