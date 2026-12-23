import type { ProviderOptions, Task } from "../tasks/model.ts";

export function optionsForProvider<T extends Record<string, unknown>>(
  options: ProviderOptions | undefined,
  provider: string,
): T {
  return (options?.[provider] ?? {}) as T;
}

export function withProviderOptions(
  options: ProviderOptions | undefined,
  provider: string,
  value: Record<string, unknown>,
): ProviderOptions {
  return { ...options, [provider]: value };
}

/**
 * What a session reports beside what its task requested: what it runs with,
 * its speed, and its latest prompt cache and context usage records.
 */
const SESSION_OPTIONS = [
  "effective",
  "speed",
  "prompt_cache",
  "context_usage",
  "token_usage",
] as const;

export type SessionOptionKey = (typeof SESSION_OPTIONS)[number];

/** A task's provider options without what its session reported. */
export const requestedOptions = (options: Record<string, unknown>) =>
  Object.fromEntries(
    Object.entries(options).filter(
      ([key]) => !(SESSION_OPTIONS as readonly string[]).includes(key),
    ),
  );

/** A task's options with one value its session reported. */
export function withSessionOption(
  {
    provider,
    provider_options: options,
  }: Pick<Task, "provider" | "provider_options">,
  key: SessionOptionKey,
  value: Record<string, unknown> | undefined,
): ProviderOptions {
  return withProviderOptions(options, provider, {
    ...optionsForProvider(options, provider),
    [key]: value,
  });
}

export function assertSelectedProviderOptions(
  provider: string,
  options: ProviderOptions | undefined,
) {
  if (Object.keys(options ?? {}).some((id) => id !== provider)) {
    throw new Error("Options must be namespaced under the selected provider");
  }
}
