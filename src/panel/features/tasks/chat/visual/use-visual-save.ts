import { useLayoutEffect, useRef, useState } from "react";

import { useController } from "../../../../app/state/controller-context.tsx";
import { errorMessage } from "../../../../shared/utils/error-message.ts";

/** Only the latest action on the current image or visual may leave feedback. */
export function useVisualSave(version: string) {
  const { transport } = useController();
  const [note, setNote] = useState<string>();
  const latest = useRef<symbol>(undefined);

  useLayoutEffect(() => {
    setNote(undefined);

    return () => {
      latest.current = undefined;
    };
  }, [version]);

  function startAction() {
    const action = Symbol();
    latest.current = action;
    setNote(undefined);

    return () => action === latest.current;
  }

  /** Build the file in the theme at the click. A cancelled save needs no notice. */
  async function save(file: (root: Element) => File | Promise<File>) {
    const current = startAction();

    try {
      const result = await transport.saveFile(
        await file(document.documentElement),
      );

      if (current() && result === "unsupported") {
        setNote("This host can't save files.");
      }
    } catch (error) {
      if (current()) setNote(errorMessage(error));
    }
  }

  return { note, save, startAction };
}
