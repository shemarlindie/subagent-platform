import type { ReactNode } from "react";

import { LazyBlock } from "../../shared/components/lazy-block/lazy-block.tsx";

type Props<T> = {
  rows: T[];
  /** TableView renders the first row separately in its header. */
  tableBody?: boolean;
  children: (row: T, index: number) => ReactNode;
};

/** Builds only the rows near the reader, including their syntax highlighting or cells. */
export function PreviewRows<T>({ rows, tableBody, children }: Props<T>) {
  const blocks: ReactNode[] = [];
  const first = tableBody ? 1 : 0;

  for (let start = first; start < rows.length; start += 200) {
    const end = Math.min(start + 200, rows.length);
    const count = end - start;

    blocks.push(
      <LazyBlock
        key={start}
        as={tableBody ? "tbody" : "div"}
        eager={start === first}
        estimate={tableBody ? count * 27 : `${count}lh`}
      >
        {() =>
          rows
            .slice(start, end)
            .map((row, index) => children(row, start + index))
        }
      </LazyBlock>,
    );
  }

  return blocks;
}
