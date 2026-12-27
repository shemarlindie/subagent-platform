import { Dialog } from "@base-ui/react/dialog";
import type { ReactNode } from "react";

import { useSnapshot } from "../../app/state/controller-context.tsx";
import { ActionFailureBanner } from "../components/action-failure/action-failure-banner.tsx";
import { buttonClass } from "../components/button/button.tsx";
import { Icon } from "../components/icons/icons.tsx";

type TitleProps = {
  title: ReactNode;
  children?: ReactNode;
};

export function DialogTitleBar({
  title,
  children,
  busy,
  id,
}: TitleProps & { busy: boolean; id?: string }) {
  return (
    <div className="dialog-heading">
      <Dialog.Title id={id}>{title}</Dialog.Title>
      {children}
      <Dialog.Close
        type="button"
        className={buttonClass("ghost", { className: "dialog-close" })}
        aria-label="Close"
        disabled={busy}
      >
        <Icon name="close" size={10} />
      </Dialog.Close>
    </div>
  );
}

export function DialogHeading({
  title,
  subtitle,
  children,
}: TitleProps & { subtitle?: ReactNode }) {
  const { busy, dialog } = useSnapshot(["busy", "dialog"]);

  return (
    <>
      <DialogTitleBar title={title} busy={busy} id="dialog-title">
        {children}
      </DialogTitleBar>
      {subtitle}
      {dialog && <ActionFailureBanner />}
    </>
  );
}
