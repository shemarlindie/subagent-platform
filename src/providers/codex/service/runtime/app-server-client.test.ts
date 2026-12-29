import { PassThrough } from "node:stream";

import { expect, it } from "vitest";

import { AppServerClient, ConnectionLost } from "./app-server-client.ts";

it("rejects pending requests when the server output pipe fails", async () => {
  const output = new PassThrough();
  const connecting = AppServerClient.connect(new PassThrough(), output);
  output.destroy(new Error("Read failed"));
  await expect(connecting).rejects.toBeInstanceOf(ConnectionLost);
});
