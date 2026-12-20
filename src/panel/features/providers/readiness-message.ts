import { providerMetadata } from "../../../core/shared/providers/metadata.ts";
import type { Worker } from "./types.ts";

/** Match the worker's executable or suggested command without parsing paths out of prose. */
export function readinessMessage<T>(
  { readiness, provider, metadata }: Worker,
  code: (text: string, index: number) => T,
) {
  if (!readiness?.message) return;
  const { message, details } = readiness;
  const { executable } = details;

  const target = [
    executable && `${executable} --version`,
    executable,
    providerMetadata(provider, metadata)?.signInCommand,
    `${provider} --version`,
  ].find((value) => value && message.includes(value));

  if (!target) return message;

  return message
    .split(target)
    .flatMap((part, index) => (index ? [code(target, index), part] : [part]));
}
