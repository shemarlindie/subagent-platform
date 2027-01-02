import { DatabaseSync } from "node:sqlite";

import { dataDirectory } from "../../platform/service/environment.ts";
import { databasePath } from "../../platform/service/runtime.ts";

/**
 * Whether the user's agents get the additional tools. The stdio proxy lists
 * its tools before the service is ready, so it reads the saved setting here.
 */
export function savedAdditionalTools(owner: string) {
  try {
    using database = new DatabaseSync(databasePath(dataDirectory()), {
      readOnly: true,
    });

    const saved = database
      .prepare(
        "SELECT body ->> '$.chat.additional_tools' AS enabled FROM user_settings WHERE owner = ?",
      )
      .get(owner);

    return saved?.enabled !== 0;
  } catch {
    // A new install has no database yet.
    return true;
  }
}
