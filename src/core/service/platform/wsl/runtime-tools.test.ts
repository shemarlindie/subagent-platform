import { expect, test } from "vitest";

import { wsl2Distros } from "./runtime-tools.ts";

test("only version 2 distros are listed, whatever Windows' language", () => {
  const list = [
    "  NAME              STATE           VERSION",
    "* Ubuntu            Running         2",
    "  Old Debian        Stopped         1",
    "  My Distro 24.04   Wird ausgeführt 2",
    "",
  ].join("\r\n");

  expect(wsl2Distros(list)).toEqual(["Ubuntu", "My Distro 24.04"]);
});
