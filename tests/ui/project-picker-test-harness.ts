import { expect } from "vitest";

import { act, type FakeTransport } from "./panel-test-support.ts";

export type RegistrationOptions = {
  picked?: string | null;
  browseError?: string;
  registerError?: string;
  canonicalRepository?: string;
};

export function configureProjectRegistration(
  transport: FakeTransport,
  options: RegistrationOptions = {},
) {
  transport.handlers.app_browse_project = () => {
    if (options.browseError) throw new Error(options.browseError);

    return { repository: options.picked ?? null };
  };

  transport.handlers.app_register_project = (args) => {
    if (options.registerError) throw new Error(options.registerError);

    const project = {
      repository: options.canonicalRepository ?? String(args.repository),
      kind: "repository",
    };

    transport.projects.push(project);

    return project;
  };
}

/** Hold a native picker response until the test has changed the active draft or scope. */
export function holdProjectPicker(transport: FakeTransport) {
  const result = Promise.withResolvers<{ repository: string }>();
  transport.handlers.app_browse_project = () => result.promise;

  return async (repository: string) => {
    expect(transport.callsFor("app_browse_project")).toHaveLength(1);

    await act(async () => result.resolve({ repository }));
  };
}
