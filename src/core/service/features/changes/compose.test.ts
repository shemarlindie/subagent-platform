import assert from "node:assert/strict";

import {
  applyPatch,
  diffLines,
  structuredPatch,
  type StructuredPatchHunk as Hunk,
} from "diff";
import { describe, expect, it } from "vitest";

import { composeHunks } from "./compose.ts";

function apply(base: string, hunks: Hunk[]) {
  return applyPatch(base, {
    ...structuredPatch("file.txt", "file.txt", "", ""),
    hunks,
  });
}

function patch(before: string, after: string, context = 3) {
  return structuredPatch("file.txt", "file.txt", before, after, "", "", {
    context,
  }).hunks;
}

function composeVersions(versions: string[], created = false, context = 3) {
  let hunks: Hunk[] = [];
  const [first = "", ...later] = versions;
  let previous = first;

  for (const version of later) {
    hunks = composeHunks(hunks, patch(previous, version, context), created);
    previous = version;
  }

  return hunks;
}

function changedLines(hunks: Hunk[]) {
  return hunks
    .flatMap((hunk) => hunk.lines)
    .filter((line) => /^[+-]/u.test(line)).length;
}

describe("composeHunks", () => {
  it("cancels added and removed lines across a known region", () => {
    const base = "first\nsecond\nthird\n";
    const intermediate = "first\nthird\n";
    const restored = "first\nsecond\nthird\n";
    expect(composeVersions([base, intermediate, restored])).toEqual([]);
    expect(composeVersions(["", base, intermediate, ""], true)).toEqual([]);
  });

  it("keeps hunks separate across unknown lines and limits context", () => {
    const base = Array.from(
      { length: 30 },
      (_, index) => `line ${index}\n`,
    ).join("");

    const first = base.replace("line 2\n", "first edit\n");
    const final = first.replace("line 25\n", "second edit\n");
    const hunks = composeVersions([base, first, final], false, 1);
    expect(hunks).toHaveLength(2);
    expect(hunks.every((hunk) => hunk.oldLines === 3)).toBe(true);
    expect(apply(base, hunks)).toBe(final);
  });

  it("keeps large created files within ordinary array call limits", () => {
    const count = 130_000;

    const edit: Hunk = {
      oldStart: 1,
      oldLines: 0,
      newStart: 1,
      newLines: count,
      lines: Array.from({ length: count }, (_, index) => `+line ${index}`),
    };

    const [composed] = composeHunks([], [edit], true);
    expect(composed?.newLines).toBe(count);
    expect(composed?.lines.at(-1)).toBe(`+line ${count - 1}`);
  });

  it.each([
    ["one", "one\n", "one"],
    ["one\n", "one", "one\n"],
    ["one", "two", "three"],
    ["first\nlast", "first\nlast\nnew", "first\nlast\nnew\n"],
    ["first\nlast", "first", ""],
    ["", "one", "one\ntwo"],
  ])("preserves final newline changes through %j", (...versions) => {
    const hunks = composeVersions(versions);

    expect(apply(versions[0], hunks)).toBe(versions.at(-1));

    if (versions[0] === versions.at(-1)) expect(hunks).toEqual([]);
  });

  it.each([0, 1, 2])(
    "places pure insertions at offset %i in both conventions",
    (offset) => {
      const base = "first\nsecond\n";
      const lines = ["first", "second"];
      lines.splice(offset, 0, "inserted");
      const after = lines.join("\n") + "\n";
      const jsdiff = patch(base, after, 0);

      const claude = jsdiff.map((hunk) => ({
        ...hunk,
        oldStart: hunk.oldStart - 1,
      }));

      expect(apply(base, composeHunks([], jsdiff))).toBe(after);

      expect(composeHunks([], claude)).toEqual(composeHunks([], jsdiff));
    },
  );

  it("places insertion-only hunks after earlier hunks change the line count", () => {
    const base = "a\nb\nc\nd\ne\nf\n";
    const after = "first\nsecond\na\nb\nc\nd\ne\nf\nlast\n";
    const hunks = composeHunks([], patch(base, after, 0));
    expect(apply(base, hunks)).toBe(after);
  });

  it("rejects contradictory context, removals and EOF markers", () => {
    const stored = patch("one\ntwo\n", "one\nthree\n");

    expect(() =>
      composeHunks(stored, patch("other\nthree\n", "changed\nthree\n")),
    ).toThrow(/contradicts/u);

    expect(() =>
      composeHunks(stored, patch("one\nother\n", "one\nfour\n")),
    ).toThrow(/contradicts/u);

    expect(() =>
      composeHunks(stored, patch("one\nthree", "one\nfour")),
    ).toThrow(/contradicts/u);

    expect(() =>
      composeHunks(
        patch("", "one", 0),
        patch("one\nextra\n", "one\nextra\nlast\n", 0),
        true,
      ),
    ).toThrow(/end/u);
  });

  it("rejects malformed hunk bodies and overlapping coordinates", () => {
    const [hunk] = patch("old\n", "new\n");
    assert.ok(hunk);

    expect(() => composeHunks([], [{ ...hunk, oldLines: 2 }])).toThrow(
      /counts/u,
    );

    expect(() =>
      composeHunks([], [{ ...hunk, lines: ["?old", "+new"] }]),
    ).toThrow(/operation/u);

    expect(() =>
      composeHunks([], [{ ...hunk, lines: ["\\ No newline at end of file"] }]),
    ).toThrow(/marker/u);

    expect(() => composeHunks([], [hunk, hunk])).toThrow(/overlap/u);
  });
});

function runFuzz(context: number, created: boolean, repeated: boolean) {
  let seed = 17 + context;

  const random = () => {
    seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0;

    return seed / 2 ** 32;
  };

  const pick = (count: number) => Math.floor(random() * count);
  let serial = 0;

  const nextLine = () =>
    repeated ? `word ${pick(4)}` : `unique line ${serial++}`;

  const render = (lines: string[], newline: boolean) =>
    lines.join("\n") + (lines.length && newline ? "\n" : "");

  for (let run = 0; run < 200; run++) {
    let lines = created ? [] : Array.from({ length: pick(30) }, nextLine);
    const base = render(lines, random() > 0.5);
    let current = base;
    let hunks: Hunk[] = [];
    const versions = [{ lines, text: base }];

    for (let step = 0; step < 6; step++) {
      let next: string;

      if (random() < 0.15) {
        const version = versions[pick(versions.length)];
        assert.ok(version);
        lines = version.lines;
        next = version.text;
      } else {
        lines = [...lines];

        for (
          let operation = 0, count = 1 + pick(3);
          operation < count;
          operation++
        ) {
          const at = pick(lines.length + 1);

          lines.splice(
            at,
            pick(4),
            ...Array.from({ length: pick(4) }, nextLine),
          );
        }

        next = render(lines, random() > 0.5);
      }

      const edit = patch(current, next, context);

      // Claude uses the preceding line as oldStart for context-free insertions.
      if (run % 2) {
        for (const hunk of edit) {
          if (hunk.oldLines === 0) hunk.oldStart--;
        }
      }

      hunks = composeHunks(hunks, edit, created);

      expect(apply(base, hunks), `run ${run}, step ${step}`).toBe(next);

      if (!repeated) {
        if (base === next) expect(hunks).toEqual([]);

        const minimal = diffLines(base, next)
          .filter((part) => part.added || part.removed)
          .reduce((total, part) => total + part.count, 0);

        expect(changedLines(hunks)).toBe(minimal);
      }

      versions.push({ lines, text: next });
      current = next;
    }
  }
}

describe("seeded composition fuzz", () => {
  for (const context of [0, 1, 3]) {
    for (const created of [false, true]) {
      for (const repeated of [false, true]) {
        it(`replays context=${context}, created=${created}, repeated=${repeated} (C1 to C4)`, () => {
          runFuzz(context, created, repeated);
        });
      }
    }
  }
});
