import type { AccountInfo } from "@anthropic-ai/claude-agent-sdk";

/**
 * Whether a session's account report clearly says there is nothing to sign in
 * with. `claude auth status` can't tell, as it misses a project's own key.
 */
export const isSignedOut = (account: AccountInfo | undefined) =>
  account?.apiProvider === "firstParty" &&
  account.tokenSource === "none" &&
  !account.apiKeySource;
