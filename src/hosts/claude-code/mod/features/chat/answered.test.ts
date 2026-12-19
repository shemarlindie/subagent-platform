import { expect, test, vi } from "vitest";

import { LocalState } from "../../runtime/local-state.ts";
import { holdAnswer, requestResult } from "./answered.ts";

test("only the visible request can receive a confirmation", () => {
  const local = new LocalState(vi.fn(), vi.fn());

  const request = {
    id: "current",
    kind: "permission",
    tool: "Bash",
    input: { command: "npm test" },
  } as const;

  requestResult(local, "previous");
  expect(requestResult(local, request.id)).toBeUndefined();
  holdAnswer(local, request, "Approved");
  holdAnswer(local, { ...request, id: "previous" }, "Denied");

  const result = requestResult(local, request.id);
  expect(result).toMatchObject({ text: "Approved", target: "npm test" });
  expect(requestResult(local)).toEqual(result);

  expect(requestResult(local, "next")).toBeUndefined();

  expect(requestResult(local)).toEqual({
    text: "This request is no longer pending.",
  });
});
