import {
  setup,
  TestProvider,
} from "../../../../core/service/features/tasks/runtime/control-test-harness.ts";
import { claudeMetadata } from "../../shared/metadata.ts";
import { claudeTaskPolicy } from "./task-policy.ts";

/** Exercise Claude's real permission policy with a fixture worker. */
export async function setupClaudePermissions(provider = new TestProvider()) {
  provider.id = "claude";
  provider.taskPolicy = claudeTaskPolicy;
  provider.metadata = claudeMetadata;

  const { c, store, repo } = await setup(provider, 1);

  const request = {
    provider: "claude",
    repository: repo,
    description: "Implement a change",
    worker_profile: "implementer",
    workspace_strategy: "current_repo",
  };

  return { c, store, request };
}
