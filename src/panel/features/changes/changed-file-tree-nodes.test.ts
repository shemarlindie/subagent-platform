import { expect, test } from "vitest";

import { changedFileTree, type TreeNode } from "./changed-file-tree-nodes.ts";
import { listedChange } from "./changes-test-harness.ts";

/** The tree as indented names, which reads more plainly than nested objects. */
function outline(nodes: TreeNode[], depth = 0): string[] {
  return nodes.flatMap((node) =>
    node.kind === "file"
      ? [`${"  ".repeat(depth)}${node.name}`]
      : [
          `${"  ".repeat(depth)}${node.name}/`,
          ...outline(node.children, depth + 1),
        ],
  );
}

test("directories come first, and single-directory chains join into one row", () => {
  const tree = changedFileTree(
    [
      "README.md",
      "src/panel/features/changes/a.ts",
      "src/panel/features/changes/b.ts",
      "src/panel/shared/c.ts",
      "docs/guide.md",
    ].map(listedChange),
  );

  expect(outline(tree)).toEqual([
    "src/panel/",
    "  features/changes/",
    "    a.ts",
    "    b.ts",
    "  shared/",
    "    c.ts",
    "docs/",
    "  guide.md",
    "README.md",
  ]);

  const [src] = tree;
  expect(src?.kind === "directory" && src.path).toBe("src/panel");
});
