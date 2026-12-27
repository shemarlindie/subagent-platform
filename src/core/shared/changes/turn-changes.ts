/** One recorded path. An incomplete edit has no reliable line counts. */
export type TurnFile = {
  path: string;
  status: "added" | "modified" | "deleted";
  source: "tool" | "command";
  additions: number | null;
  deletions: number | null;
  incomplete: boolean;
};

/** Net edits reported by the worker, independent of later workspace contents. */
export type TurnChanges = {
  files: TurnFile[];
  additions: number;
  deletions: number;
  unrecorded_commands?: true;
  /** Whether Git was absent during the turn with the command gap, if known. */
  no_git?: boolean;
};
