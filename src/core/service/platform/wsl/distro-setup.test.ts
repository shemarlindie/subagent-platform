import { expect, test } from "vitest";

import { setupProblem } from "./distro-setup.ts";

const output = ({
  kernel = "6.18.58.1-microsoft-standard-WSL2",
  node = "v24.24.0",
}) =>
  `kernel=${kernel}\nnode=${node}\ngit=git version 2.53.0\nentry=yes\ninterop=yes\n`;

test.for([
  ["WSL1", { kernel: "4.4.0-26100-Microsoft" }, /not a WSL2 distro/],
  ["old Node", { node: "v22.11.0" }, /has Node\.js v22\.11\.0/],
  ["missing Node", { node: "" }, /Node\.js was not found/],
] as const)("the setup check names the problem: %s", ([, found, problem]) => {
  expect(setupProblem("Ubuntu", output(found))).toMatch(problem);
});

test("a distro with everything it needs has no problem", () => {
  expect(setupProblem("Ubuntu", output({}))).toBeUndefined();
});
