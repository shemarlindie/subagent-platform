import { readFileSync, renameSync, writeFileSync } from "node:fs";
import { join } from "node:path";

import type { ServiceIdentity } from "./identity.ts";
import type { ProcessIdentity } from "./process-info.ts";

type ServiceMetadata = ServiceIdentity &
  Partial<ProcessIdentity> & {
    origin: string;
    pid: number;
  };

/** Publish the lease owner's address and identity together for other processes. */
export function publishService(data: string, metadata: ServiceMetadata) {
  const file = join(data, "service.json");
  const temporary = `${file}.${metadata.pid}.tmp`;
  writeFileSync(temporary, JSON.stringify(metadata), { mode: 0o600 });
  renameSync(temporary, file);
}

/** Older installations can omit fields. Only use listener details at the matching origin. */
export function readServiceMetadata(
  data: string,
  origin?: string,
): Partial<ServiceMetadata> | undefined {
  try {
    const metadata = JSON.parse(
      readFileSync(join(data, "service.json"), "utf8"),
    );

    if (!origin || new URL(metadata.origin).origin === origin) {
      return metadata ?? undefined;
    }
  } catch {
    // Discovery and owner verification can both run before publication.
  }

  return undefined;
}
