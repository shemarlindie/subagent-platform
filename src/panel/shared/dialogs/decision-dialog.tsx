import {
  Dialog,
  type DialogRootChangeEventDetails,
} from "@base-ui/react/dialog";
import { useLayoutEffect, useRef, type ReactNode, type RefObject } from "react";

import { DialogTitleBar } from "./dialog-heading.tsx";

interface DecisionDialogProps {
  kind: string;
  title: string;
  busy: boolean;
  onClose: () => void;
  initialFocus?: RefObject<HTMLElement | null>;
  finalFocus?: Dialog.Popup.Props["finalFocus"];
  children: ReactNode;
}

/** A decision owned by the calling form can open over it without replacing its draft. */
export function DecisionDialog({
  kind,
  title,
  busy,
  onClose,
  initialFocus,
  finalFocus,
  children,
}: DecisionDialogProps) {
  const popup = useRef<HTMLDivElement>(null);

  // A replaced or disabled action can leave keyboard focus on the document.
  useLayoutEffect(() => {
    if (!busy && document.activeElement === document.body) {
      const target =
        initialFocus?.current ??
        popup.current?.querySelector<HTMLElement>(".dialog-close");

      target?.focus();
    }
  }, [busy, children, initialFocus]);

  function openChanged(open: boolean, event: DialogRootChangeEventDetails) {
    if (busy) event.cancel();
    else if (!open) onClose();
  }

  return (
    <Dialog.Root open disablePointerDismissal onOpenChange={openChanged}>
      <Dialog.Portal>
        <Dialog.Backdrop className="dialog-overlay" forceRender />
        <Dialog.Popup
          ref={popup}
          className="dialog decision-dialog"
          data-kind={kind}
          initialFocus={initialFocus}
          finalFocus={finalFocus}
        >
          <DialogTitleBar title={title} busy={busy} />
          {children}
        </Dialog.Popup>
      </Dialog.Portal>
    </Dialog.Root>
  );
}
