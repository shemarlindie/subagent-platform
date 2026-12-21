import assert from "node:assert/strict";
import { rm, writeFile } from "node:fs/promises";
import { join } from "node:path";

import { test } from "vitest";

import { testDirectory } from "../../../../../tests/support/helpers.ts";
import { preloadPanelHtml, readPanelHtml } from "./panel-html.ts";

test("serves a rebuilt page, and the last copy once the page is removed", async (t) => {
  const path = join(await testDirectory(t, "panel-html-"), "app.html");
  await writeFile(path, "<html>first</html>");
  preloadPanelHtml(path);
  await writeFile(path, "<html>rebuilt</html>");
  assert.equal(await readPanelHtml(path), "<html>rebuilt</html>");
  await rm(path);
  assert.equal(await readPanelHtml(path), "<html>rebuilt</html>");
});
