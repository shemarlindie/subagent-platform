import { expect } from "vitest";

import { act, type FakeTransport } from "./panel-test-support.ts";

/** Hold a native picker response until the test has changed the active draft or scope. */
export function holdProjectPicker(transport: FakeTransport) {
  const result = Promise.withResolvers<{ repository: string }>();
  const original = transport.tool.bind(transport);

  transport.tool = async <T>(
    name: string,
    args: Record<string, unknown> = {},
  ): Promise<T> => {
    if (name !== "app_browse_project") return original<T>(name, args);
    transport.calls.push({ name, args });

    return result.promise as Promise<T>;
  };

  return async (repository: string) => {
    expect(
      transport.calls.filter((call) => call.name === "app_browse_project"),
    ).toHaveLength(1);

    await act(async () => result.resolve({ repository }));
  };
}
