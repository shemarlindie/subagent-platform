// Prints each fixture task's id, title and what it shows, for `dw_task=<id>`
// links:
// npm run panel:fixtures
import { fixtureNotes } from "./fixture-notes.ts";
import { previewTasks } from "./fixtures.ts";

for (const { id, title } of previewTasks) {
  console.log([id, title, fixtureNotes[id]].filter(Boolean).join("\t"));
}
