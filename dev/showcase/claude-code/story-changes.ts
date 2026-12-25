// The files Codex changes in the Claude Code demo's task.
import { closeFixtureService } from "../../panel/fixture-service/service.ts";
import {
  previewChanges,
  type ChangeFixture,
} from "../../panel/scenarios/change-fixtures.ts";
import { previewTasks } from "../../panel/scenarios/fixtures.ts";
import type { Moment } from "../story.ts";
import { STEP, storyTask } from "./story.ts";

const lines = (...text: string[]) => `${text.join("\n")}\n`;

const TOKEN = "src/auth/token.ts";
const TEST = "tests/login.test.ts";

const storyChanges = (edited: boolean): ChangeFixture => ({
  base: {
    [TOKEN]: lines(
      "export type Token = { sub: string; exp: number };",
      "",
      "export function isExpired(token: Token) {",
      "  return token.exp <= Date.now() / 1000;",
      "}",
    ),
    [TEST]: lines(
      'import { isExpired } from "../src/auth/token";',
      "",
      'test("accepts a token until it expires", () => {',
      '  const token = { sub: "ana", exp: Math.ceil(Date.now() / 1000) };',
      "  expect(isExpired(token)).toBe(false);",
      "});",
    ),
  },
  turns: edited
    ? [
        {
          [TOKEN]: lines(
            "export type Token = { sub: string; exp: number };",
            "",
            "export function isExpired(token: Token, now = Date.now()) {",
            "  return token.exp * 1000 <= now;",
            "}",
          ),
          [TEST]: lines(
            'import { isExpired } from "../src/auth/token";',
            "",
            'const NOW = Date.parse("2026-01-01T00:00:00Z");',
            "",
            'test("accepts a token until it expires", () => {',
            '  const token = { sub: "ana", exp: NOW / 1000 + 1 };',
            "  expect(isExpired(token, NOW)).toBe(false);",
            "});",
          ),
        },
      ]
    : [],
});

let seeded: boolean | undefined;

/** Gives the fixture service the task, whose files change once Codex has edited them. */
export function seedStory({ step }: Moment) {
  const edited = step >= STEP.testing;
  if (edited === seeded) return;
  if (seeded === undefined) previewTasks.push(storyTask);
  seeded = edited;
  previewChanges[storyTask.id] = () => storyChanges(edited);
  // The store reads each task's files once, so start another.
  closeFixtureService();
}
