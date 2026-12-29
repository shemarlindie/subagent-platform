import type { query } from "@anthropic-ai/claude-agent-sdk";

import { LruCache } from "../../../../core/service/platform/lru-cache.ts";
import type { ProviderReadiness } from "../../../../core/shared/providers/types.ts";
import type { ClaudeCli } from "../configuration/executable.ts";
import { ClaudeDiscovery } from "./discovery.ts";

/**
 * One discovery per project folder and configuration, as both change what a
 * session loads.
 */
export class ClaudeDiscoveries {
  accountChanged?: (repository?: string) => void;

  clear() {
    this.discoveries = new LruCache(32);
  }

  private discoveries = new LruCache<string, ClaudeDiscovery>(32);

  constructor(
    private launch: typeof query,
    private cli: Pick<ClaudeCli, "status">,
    private workers?: string,
  ) {}

  /** Throws the installation's message when Claude Code can't run. */
  async get(
    useSettings: boolean,
    repository?: string,
    checked?: ProviderReadiness,
  ) {
    const status = checked ?? (await this.cli.status());
    const { executable: path, version } = status.details;
    if (!status.ready || !path) throw new Error(status.message);
    // Empty setting sources need no checkout. Share the neutral sign-in and catalog read.
    if (!useSettings) repository = undefined;
    const key = JSON.stringify([path, version, repository, useSettings]);

    const cached = this.discoveries.get(key);
    if (cached) return cached;

    const discovery = new ClaudeDiscovery(
      this.launch,
      path,
      { claude_code_settings: useSettings },
      undefined,
      repository,
      this.workers,
      () => {
        if (this.discoveries.get(key) === discovery) {
          if (!repository) {
            this.clear();
            this.discoveries.set(key, discovery);
          }

          this.accountChanged?.(repository);
        }
      },
    );

    this.discoveries.set(key, discovery);

    return discovery;
  }
}
