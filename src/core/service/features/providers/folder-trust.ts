import type {
  FolderDecision,
  FolderTrust,
  TrustPrompt,
} from "../../../shared/projects/folder-trust.ts";

export interface ProviderFolderTrust {
  read(repository: string): Promise<FolderTrust>;
  /** A start may only fill an unset decision in the reviewed home. */
  write(
    decision: FolderDecision,
    check: () => void,
    expectedHome?: string,
  ): Promise<TrustPrompt & { home: string }>;
  /** Notifies after each attempt to save trust, as a failed one can still apply. */
  watch(listener: (repository: string) => void): void;
}
