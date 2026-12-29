import { useState, type DragEvent, type KeyboardEvent } from "react";

import { useController } from "../../../app/state/controller-context.tsx";

export type RowReorder = {
  container: {
    draggable: boolean;
    "data-dragging"?: true;
    "data-drop"?: "before" | "after";
    onDragStart: (event: DragEvent<HTMLDivElement>) => void;
    onDragOver: (event: DragEvent<HTMLDivElement>) => void;
    onDragEnd: () => void;
  };
  onKeyDown: (event: KeyboardEvent<HTMLElement>) => void;
};

type Drag = { id: string; over?: number };

/** Move a row by dragging or Alt+Up/Down. Rows before `first` stay fixed. */
export function useRowReorder<T extends { id: string }>(
  items: T[],
  move: (item: T, index: number) => Promise<boolean>,
  first = 0,
) {
  const controller = useController();
  const [drag, setDrag] = useState<Drag>();

  function onDrop(event: DragEvent<HTMLElement>) {
    event.preventDefault();
    setDrag(undefined);
    if (drag?.over === undefined) return;
    const from = items.findIndex((item) => item.id === drag.id);
    const item = items[from];
    if (!item || from < first) return;

    // The insertion point counts the dragged row, which leaves its place.
    const to = Math.max(first, drag.over > from ? drag.over - 1 : drag.over);
    if (to !== from && to < items.length) controller.run(() => move(item, to));
  }

  function edge(index: number) {
    if (drag?.over === index) return "before";
    if (drag?.over === index + 1 && index === items.length - 1) return "after";

    return undefined;
  }

  function row(item: T, index: number, text: string): RowReorder {
    return {
      container: {
        draggable: index >= first,
        "data-dragging": drag?.id === item.id || undefined,
        "data-drop": edge(index),
        onDragStart(event) {
          if (!event.currentTarget.draggable) return;
          event.dataTransfer.effectAllowed = "move";
          event.dataTransfer.setData("text/plain", text);
          setDrag({ id: item.id });
        },
        onDragOver(event) {
          if (!drag) return;
          const box = event.currentTarget.getBoundingClientRect();
          const after = event.clientY > box.top + box.height / 2;
          const over = Math.max(first, index + (after ? 1 : 0));
          if (drag.over !== over) setDrag({ ...drag, over });
        },
        onDragEnd: () => setDrag(undefined),
      },
      onKeyDown(event) {
        const offset = { ArrowUp: -1, ArrowDown: 1 }[event.key];

        if (!event.altKey || !offset || event.target !== event.currentTarget) {
          return;
        }

        event.preventDefault();
        const to = index + offset;
        if (to < first || to >= items.length) return;
        const row = event.currentTarget;

        controller.run(async () => {
          // Moving a row in the DOM can drop its focus.
          if (await move(item, to)) row.focus({ preventScroll: true });
        });
      },
    };
  }

  return {
    row,
    group: {
      onDragOver: (event: DragEvent<HTMLElement>) => {
        if (drag) event.preventDefault();
      },
      onDrop,
    },
  };
}
