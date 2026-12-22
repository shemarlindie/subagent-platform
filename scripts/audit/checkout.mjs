import { execFileSync } from "node:child_process";
import { lstatSync, mkdirSync, readFileSync, symlinkSync } from "node:fs";
import { join, resolve } from "node:path";

import { structuredPatch } from "diff";

import { testModule } from "../lint/source-boundaries.mjs";

function git(...args) {
  return execFileSync("git", args, {
    encoding: "utf8",
    maxBuffer: 32 * 1024 * 1024,
  });
}

export function area(file) {
  if (file.startsWith("tests/") || testModule.test(file)) return "test";

  return /^(src|plugins)\//.test(file) ? "source" : "tool";
}

/** Match each baseline occurrence once, preferring unchanged union members. */
export function classify(current, prior, touched) {
  const key = ({ file, name, issue }) => JSON.stringify([file, name, issue]);

  const findings = current.map((item) => {
    let status = "all";
    if (prior) status = touched(item.file, item.line) ? "touched" : "existing";

    return { ...item, area: area(item.file), status };
  });

  if (!prior) return findings;
  const remaining = Map.groupBy(prior, key);

  for (const status of ["existing", "touched"]) {
    for (const item of findings) {
      if (item.status === status && !remaining.get(key(item))?.pop()) {
        item.status = "new";
      }
    }
  }

  return findings;
}

function checkout(root, names) {
  const files = new Set(
    names
      .split("\0")
      .filter(
        (file) =>
          /\.(?:[cm]?[jt]sx?|css|html|py|sh)$/.test(file) &&
          lstatSync(join(root, file), { throwIfNoEntry: false })?.isFile(),
      ),
  );

  if (![...files].some((file) => area(file) === "source")) {
    throw new Error("No source files to audit");
  }

  return { root, files };
}

/** Pair the working tree, including untracked files, with an isolated merge base. */
export function checkouts(temp, target) {
  const current = checkout(
    process.cwd(),
    git("ls-files", "-z", "--cached", "--others", "--exclude-standard"),
  );

  if (!target) return { current };
  const base = git("merge-base", "--", target, "HEAD").trim();
  const root = join(temp, "base");
  mkdirSync(root);

  // Use the same installed tools for both revisions.
  const archive = join(temp, "base.tar");
  git("archive", "--output", archive, base);
  // GNU tar treats a drive letter in an absolute archive path as a remote host.
  execFileSync("tar", ["-xf", "../base.tar"], { cwd: root });
  symlinkSync(resolve("node_modules"), join(root, "node_modules"), "junction");
  const previous = checkout(root, git("ls-tree", "-rz", "--name-only", base));

  return { current, previous, base };
}

/** Match spans against added lines. Deletions alone have no current span. */
export function changedLines(previous, current) {
  const changes = new Map();

  if (previous) {
    for (const file of current.files) {
      const path = join(previous.root, file);
      const before = previous.files.has(file) ? readFileSync(path, "utf8") : "";
      const after = readFileSync(join(current.root, file), "utf8");
      if (before === after) continue;

      changes.set(
        file,
        structuredPatch(file, file, before, after, "", "", { context: 0 })
          .hunks,
      );
    }
  }

  return (file, start, end = start) =>
    changes
      .get(file)
      ?.some(
        (h) =>
          h.newLines && h.newStart <= end && h.newStart + h.newLines > start,
      ) === true;
}
