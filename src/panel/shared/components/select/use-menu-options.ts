import { useState } from "react";

/** Hold only the visible choices. Validation continues to use the latest worker policy. */
export function useMenuOptions<T>(options: T, stable = true) {
  const [opened, setOpened] = useState<T>();

  return {
    open: opened !== undefined,
    options: opened ?? options,
    onOpenChange: (open: boolean) =>
      setOpened(open && stable ? options : undefined),
  };
}
