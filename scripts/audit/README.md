# Code audit

Fetch the target branch and run `npm run audit:code` from the repository root.
The audit compares the checkout, including staged, unstaged and untracked files,
with the merge base of `HEAD` and `origin/main`. Use
`npm run audit:code -- --base origin/other` for another target or `--all` for a
whole-repository snapshot.

Read the comparison in `.subagent-platform/audit/run-*/summary.txt` or the
Actions job summary. On same-repository PRs, the bot updates one comment when
the base commit contains the writer and permissions allow it. Check duplicated
lines alongside the rate. Scanning more lines can lower the rate without
removing any copies.

Any new duplicate pair or unused-code candidate triggers a nonblocking review
warning, even when removals offset additions in the totals.

In the local reports or the PR's `code-audit` artifact, review new findings
first, then existing matches that touch edits. An asterisk marks the edited
side. Editing a fragment can give it a new jscpd fingerprint. Adding a third
copy can mark an older pair as new, so check both locations.

The duplicate scan compares TS with TSX, skips static imports and generated
files, and checks tests and harnesses separately. For focused cleanup, add
`--deep` to lower the minimum from 20 to 10 tokens across at least two lines.

The audit fails on a missing baseline or a broken or empty scan.
`npm run check:source` enforces TypeScript, lint and normal Knip rules
separately. Keep [`shipped.json`](shipped.json) aligned with the build entries
and plugin hooks.
