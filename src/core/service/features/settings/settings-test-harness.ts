import { testStore } from "../tasks/storage/store-test-harness.ts";
import { Settings } from "./settings.ts";

/** Settings for import and export checks that never reopen the database. */
export function transferSettings() {
  return new Settings(testStore().database, () => ["claude"]);
}
