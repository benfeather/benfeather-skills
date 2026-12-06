# skill-lint

`bun run skills` checks every folder in `skills/` with the official `skills-ref validate` (pinned in `src/validate-spec.ts`) and the house rules in `src/rules/`, then holds the findings to the ratchet allowlist. `bun run check` runs it last.

- **Harness fields**: `src/harness-fields.ts` names the frontmatter fields a harness reads beyond the spec (Claude Code's `disable-model-invocation`, for one), each with the harness that reads it. skill-lint strips them before `skills-ref validate`; any other unknown field still fails. A skill with `disable-model-invocation: true` is exempt from `description-trigger`, since only the user invokes it.
- **Budgets**: `src/budgets.ts`, with how they were set.
- **Ratchet**: `ratchet.json` lists known violations by skill, then rule, then subject. A finding not listed fails, and so does a listed one that no longer occurs: delete an entry when you fix its violation. `bun run skills -- --write-ratchet` records the current findings as the allowlist; use it only for a baseline import, and review its diff.
- **Fixtures**: `tests/fixtures/<rule>/` holds a skill that breaks that rule; `tests/fixtures/clean/` breaks none. A new rule needs its fixture, or the suite fails. `bun run skills -- --skills packages/skill-lint/tests/fixtures/<rule> --ratchet /dev/null` shows the rule firing.
