import type { query } from "@anthropic-ai/claude-agent-sdk";

import { LruCache } from "../../../../core/service/platform/lru-cache.ts";
import type { ProviderReadiness } from "../../../../core/shared/providers/types.ts";
import { ClaudeDiscovery } from "./discovery.ts";

/**
 * One discovery per project folder and configuration, as both change what a
 * session loads.
 */
export class ClaudeDiscoveries {
  private discoveries = new LruCache<string, ClaudeDiscovery>(32);

  constructor(private launch: typeof query) {}

  /** Throws the installation's message when Claude Code can't run. */
  get(status: ProviderReadiness, useSettings: boolean, repository?: string) {
    const { executable: path, version } = status.details;
    if (!status.ready || !path) throw new Error(status.message);
    const key = JSON.stringify([path, version, repository, useSettings]);

    let discovery = this.discoveries.get(key);

    if (!discovery) {
      discovery = new ClaudeDiscovery(
        this.launch,
        path,
        { claude_code_settings: useSettings },
        undefined,
        repository,
      );

      this.discoveries.set(key, discovery);
    }

    return discovery;
  }
}
