import { expect, test } from "vitest";

import { setupProblem } from "./distro-setup.ts";

const ready = {
  kernel: "6.18.58.1-microsoft-standard-WSL2",
  node: "v24.24.0",
  git: "git version 2.53.0",
  entry: "yes",
  interop: "yes",
};

const check = (found: Partial<typeof ready>) =>
  setupProblem(
    "Ubuntu",
    Object.entries(found)
      .map(([name, value]) => `${name}=${value}\n`)
      .join(""),
  );

test.for([
  ["WSL1", { ...ready, kernel: "4.4.0-26100-Microsoft" }, /not a WSL2 distro/],
  ["old Node", { ...ready, node: "v22.11.0" }, /has Node\.js v22\.11\.0/],
  ["missing Node", { ...ready, node: "" }, /Node\.js was not found/],
  ["missing Git", { ...ready, git: "" }, /Git was not found/],
  ["no interop", { ...ready, interop: undefined }, /Turn on interop/],
  ["no automount", { ...ready, entry: undefined }, /Turn on automount/],
] as const)("the setup check names the problem: %s", ([, found, problem]) => {
  const present = Object.fromEntries(
    Object.entries(found).filter(([, value]) => value !== undefined),
  );

  expect(check(present)).toMatch(problem);
});

test("a distro with everything it needs has no problem", () => {
  expect(check(ready)).toBeUndefined();
});
