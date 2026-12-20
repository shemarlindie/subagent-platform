import { expect, test } from "vitest";

import { readinessMessage } from "./readiness-message.ts";

test("formats the full version command without including the reported output", () => {
  const executable = "/Applications/Claude (Beta)/cli";

  const worker = {
    provider: "claude",
    profiles: [],
    capabilities: {},
    readiness: {
      ready: false,
      details: { executable },
      message: `${executable} --version printed "unknown", not a release.`,
    },
  };

  const message = readinessMessage(worker, (text) => ({ code: text }));

  expect(message).toContainEqual({
    code: "/Applications/Claude (Beta)/cli --version",
  });

  expect(message).toContain(' printed "unknown", not a release.');
});
