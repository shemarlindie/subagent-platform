---
name: review-and-improve
description: Review and improve current project changes for correctness, architecture, tests, cleanup, comments, and documentation under the project's instructions. Use whenever the user asks for an "improvement review", to "review and improve my changes", to clean up or harden the current diff/working tree before committing, or invokes /review-and-improve. Supports a review-only mode that reports findings without editing.
argument-hint: "[review-only] [branch]"
---

Review the project changes and resolve actionable findings within the requested scope. With `review-only`, report findings without editing. Preserve unrelated pre-existing changes. By default, review uncommitted changes. With `branch`, review every commit since `main` plus uncommitted changes.

[AGENTS.md](../../../AGENTS.md) sets the standard for every step, including what to read, code conventions, validation and writing style. This skill adds only the review procedure.

1. **Establish scope.** Inspect the diff for the chosen scope, the relevant code, and any directory-specific `CLAUDE.md` or `AGENTS.md` files. Identify the affected areas and validation commands.
2. **Inspect the changes.** Run the [code audit](../../../scripts/audit/README.md) against the target branch. Use the reports and rubric below to check each significant change for regressions and unintended behavior.
   - Check module placement and runtime boundaries against [Code ownership](../../../docs/architecture.md#code-ownership), focusing on what Oxlint does not enforce.
   - Walk each section of AGENTS.md against the diff. Report the sections you checked and any violations. An informal read of the diff does not count.
3. **Review UI design.** When the change touches panel UI, styles or client state, check the rendered result against the [Design review](../../../docs/ui-verification.md#design-review) checklist. Fix checklist failures. Recommend broader design changes, and flag visual patterns the change does not need.
4. **Prioritize findings.** Group actionable findings by area, and handle them in a deliberate order.
5. **Fix and validate each group.** Before editing, confirm the approach follows the instructions and established patterns. Keep fixes focused. Check comments against [Code conventions](../../../AGENTS.md#code-conventions). After moving docs, run markdownlint and check cross-file links. Recheck each group and its boundaries with focused tests. Repeat the audit after removals to find newly unused code.
6. **Validate and report.** Run `npm test`, or `npm run check` for a faster pass without tests. Reuse earlier results when no later change invalidates them. Isolate failures with the focused scripts in [Checks](../../../docs/development.md#checks). Flag new `oxlint-suppressions.json` entries and new file length or complexity exceptions. Report findings, resolutions and checks run or skipped. Skip report lines for steps that add nothing.

## Review rubric

- **Necessity.** Trace options, branches, state and dependencies to real uses. Check constant arguments, ignored results, write-only members and obsolete compatibility paths. Verify indirect uses, callbacks, spreads and public or generated contracts. Preserve reusable icons and catalog entries.
- **Duplication.** Look for existing utilities, components and business rules. Would the copies change together? Consolidate them or explain why they should stay separate.
- **Value and simplicity.** Does the benefit justify the complexity, coupling and upkeep? Try deletion, a smaller scope or a simpler implementation.
- **Tests and documentation.** Even when the audit finds nothing, review every test and documentation change across the full PR. What would you lose by removing it, and does that matter? Apply [Test and documentation levels](../../../AGENTS.md#test-and-documentation-levels), [Choosing test coverage](../../../docs/development.md#choosing-test-coverage) and [Documentation](../../../AGENTS.md#documentation).

Recommend **accept**, **simplify**, **reduce scope** or **reconsider**. Give evidence and trade-offs. Consider code growth, complexity, suppressions, new unused symbols, duplicated lines, duplication rate and largest match. Report the audit path, material simplifications and confirmed misses.
