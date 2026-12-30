import { expect, test } from "vitest";

import { task } from "../../../../../panel/app/state/controller-test-harness.ts";
import { listPages, type ListBlock, type ListHeights } from "./list-pages.ts";

const block = (name: string, ...ids: string[]) => ({
  name,
  heading: "section" as const,
  tasks: ids.map((id) => task(id)),
  lines: () => [],
});

function layout(
  room: number,
  blocks: (ListBlock & { name: string })[],
  changes: Partial<ListHeights> = {},
) {
  const pages = listPages(blocks, {
    room,
    section: 1,
    group: 1,
    note: 0,
    task: 1,
    line: 0,
    viewAll: 1,
    gap: 0,
    ...changes,
  });

  return pages.map((page) =>
    page.map(({ block, tasks, pending, last }) =>
      [
        block.name,
        ...tasks.map((row) => row.id),
        ...(pending ? ["loading"] : []),
        ...(last ? ["end"] : []),
      ].join(" "),
    ),
  );
}

test("a page repeats a split block's title and keeps it with its first row", () => {
  const blocks = [
    block("A", "1", "2", "3", "4"),
    block("B", "5", "6"),
    block("closed"),
  ];

  expect(layout(4, blocks)).toEqual([
    ["A 1 2 3"],
    ["A 4 end", "B 5"],
    ["B 6 end", "closed end"],
  ]);

  expect(layout(4, [block("A", "1", "2"), block("B", "3")])).toEqual([
    ["A 1 2 end"],
    ["B 3 end"],
  ]);
});

test("older tasks and View all take space before loading", () => {
  const more = { ...block("A", "1", "2", "3"), unloaded: 3 };

  expect(layout(3, [more])).toEqual([
    ["A 1 2"],
    ["A 3 loading"],
    ["A loading end"],
  ]);

  const preview = { ...block("A", "1", "2"), viewAll: true };
  expect(layout(3, [preview])).toEqual([["A 1 2"], ["A end"]]);
});

test("pages count each row's own height and the gaps between blocks", () => {
  const blocks = [
    {
      ...block("A", "1", "2", "3"),
      lines: ({ id }) => (id === "2" ? ["waiting"] : []),
    },
    block("B", "4"),
  ] satisfies ListBlock[];

  const extra = { line: 0.5, gap: 0.5 };
  expect(layout(7, blocks, extra)).toEqual([["A 1 2 3 end", "B 4 end"]]);
  expect(layout(6.5, blocks, extra)).toEqual([["A 1 2 3 end"], ["B 4 end"]]);

  expect(layout(4, blocks, extra)).toEqual([
    ["A 1 2"],
    ["A 3 end"],
    ["B 4 end"],
  ]);
});
