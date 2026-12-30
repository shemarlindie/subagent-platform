import type { GitState } from "../../../core/shared/tasks/model.ts";
import { CommandLine } from "../../shared/components/command-line/command-line.tsx";
import { Icon } from "../../shared/components/icons/icons.tsx";
import { Infotip } from "../../shared/components/infotip.tsx";
import { gitInitCommand, gitTag } from "./selectors.ts";

type ProjectGitIconProps = { git?: GitState; folder: string; name: string };

/** Explain a missing repository or first commit and offer the setup command. */
export function ProjectGitIcon({ git, folder, name }: ProjectGitIconProps) {
  const tag = gitTag(git);
  if (!tag) return null;

  return (
    <Infotip
      triggerLabel={`${tag} in ${name}`}
      label={
        <div className="project-git-note">
          {git === "none" ? (
            <>
              <p>
                No Git repository. Worktrees and Git undo are unavailable. Edits
                made by commands may not be recorded.
              </p>
              <CommandLine
                label="Set up Git"
                command={gitInitCommand(folder)}
              />
            </>
          ) : (
            <p>No commits yet. Create a commit to use an isolated worktree.</p>
          )}
        </div>
      }
    >
      <button type="button" className="text-button muted project-git-icon">
        {git === "none" ? (
          <Icon name="git-off" size={14} />
        ) : (
          <Icon name="git-commit-off" size={13} />
        )}
      </button>
    </Infotip>
  );
}
