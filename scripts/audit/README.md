# Code audit

Fetch the target branch and run `npm run audit:code` from the repository root.
It compares the checkout, including staged, unstaged and untracked files, with
the merge base of `HEAD` and `origin/main`. Use
`npm run audit:code -- --base origin/other` for another target or
`npm run audit:code -- --all` for a snapshot without a comparison.

Read `.subagent-platform/audit/run-*/summary.txt` or the Actions summary. On
same-repository PRs, the bot updates one comment when the base contains the
writer and permissions allow it.

Any new duplicate pair or unused-code candidate triggers a nonblocking warning,
even if removals offset additions. Check duplicated lines alongside the rate.
Scanning more lines can lower the rate without removing copies.

In the local reports or the PR’s `code-audit` artifact, review new findings
first, then existing matches that touch edits. An asterisk marks the edited
side. Editing a fragment can change its jscpd fingerprint. A third copy can make
an older pair appear new, so check both locations.

Audit findings are candidates for review. Confirm that removing code simplifies
the implementation without weakening a useful contract. For example, an ignored
return value can still be meaningful when a wrapper forwards a result or an
operation reports whether state changed.

The scan compares TS with TSX, skips static imports and generated files, and
scans `tests/`, colocated tests and test harnesses separately. Markdown is
outside the scan. For focused cleanup, `--deep` lowers the minimum from 20 to 10
tokens across at least two lines.

Missing baselines and broken or empty scans fail the audit.
`npm run check:source` enforces TypeScript, lint and normal Knip rules
separately. Keep [`shipped.json`](shipped.json) aligned with build entries and
plugin hooks.
