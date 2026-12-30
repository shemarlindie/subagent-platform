import { expect, test } from "vitest";

import { LocalState } from "./local-state.ts";

function recordScrolls() {
  const scrolls: unknown[] = [];

  const local = new LocalState(
    () => {},
    (to) => scrolls.push(to),
  );

  return { local, scrolls };
}

test("a revealed element scrolls into view unless the page just opened", () => {
  const { local, scrolls } = recordScrolls();

  local.reveal("needs-you");
  local.finishPage();
  local.navigate("preview:page", "worker");
  local.reveal("needs-you");
  local.finishPage();
  local.finishPage();

  expect(scrolls).toEqual([{ key: "needs-you" }, "start"]);
});

test("a conversation follows new messages again unless the reader paged into history", () => {
  const { local, scrolls } = recordScrolls();

  const live = { key: "messages", last: "2" };

  local.finishPage(live);
  local.pauseFollowing();
  local.finishPage(undefined, undefined, false);
  local.reachedEnd();
  expect(local.get("messages")).toBe("2");

  local.finishPage(undefined, undefined, true);
  scrolls.length = 0;
  local.reachedEnd();
  expect(local.get("messages")).toBeUndefined();
  expect(scrolls).toEqual(["end"]);

  local.pauseFollowing();
  local.navigate("messages", "1");
  local.resumeFollowing();
  expect(local.get("messages")).toBe("1");
});
