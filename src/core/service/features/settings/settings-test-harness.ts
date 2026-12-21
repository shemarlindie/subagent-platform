import type { TestContext } from "vitest";

import { Store } from "../tasks/storage/store.ts";
import { Settings } from "./settings.ts";

/** Settings for import and export checks that never reopen the database. */
export function transferSettings(t: TestContext) {
  const store = new Store(":memory:");
  t.onTestFinished(() => store.close());

  return new Settings(store.database, () => ["claude"]);
}
