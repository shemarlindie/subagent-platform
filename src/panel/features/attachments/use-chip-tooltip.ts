import { useRef, useState } from "react";

/** Whether the title, or a split title's start, is cut off. */
function titleTruncated(chip: HTMLElement | null) {
  const title = chip?.querySelector<HTMLElement>(".middle-ellipsis");

  return [title, ...(title?.children ?? [])].some(
    (part) => part && part.scrollWidth > part.clientWidth,
  );
}

/** Measure the current title only when the tooltip opens. */
export function useChipTooltip<T extends HTMLElement>() {
  const chip = useRef<T>(null);
  const [open, setOpen] = useState(false);
  const [truncated, setTruncated] = useState(false);

  const onOpenChange = (next: boolean) => {
    if (next) setTruncated(titleTruncated(chip.current));
    setOpen(next);
  };

  return { chip, open, truncated, onOpenChange };
}
