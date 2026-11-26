import { z } from 'zod'

import { define } from '../core/operations.ts'
import { requireSteps, stepsText } from '../verify/step-cases.ts'
import { stepRunner } from '../verify/steps.ts'
import { runToolCheck, runToolFix, toolChecks, toolFixes } from './analysis.ts'

/** Why a profile without a typescript block checks nothing, and what to do instead. */
const noTypescript =
  "The profile names no TypeScript to check: add its typescript block, or don't run check tools for a project without extensions."

define({
  name: 'check tools',
  description:
    "Fix, then check the project's own TypeScript (its extensions, as the profile's typescript block names them) with the project's own tools from its node_modules, printing one line a step, then the verdict's line (each step a case): formats (oxfmt), applies Oxlint's and Fallow's fixes (it rewrites files, so read them again before the next edit; Fallow's fix removes unused exports: restore one you still mean to use), then runs the tests with coverage (Vitest), lints (Oxlint), type-checks (TypeScript) and, given typescript.fallowConfig, health-checks (Fallow, CRAP from that coverage, off with a note on its line when a test skipped for a capability the machine lacks, such as user namespaces; and the project's minimum health score). Without a typescript block nothing runs, and it fails saying so. A step whose tool the project's node_modules lacks, as in a fresh worktree, fails PROJECT_PACKAGES_MISSING naming it: run setup (or bun install --frozen-lockfile). Run it after changing an extension; verify runs the same checks without the fixes.",
  schema: z.object({}).strict(),
  job: true,
  // In the dev shell, as the gate runs them: outside it the gdlint tests skip, turning CRAP off.
  dev: true,
  handler: async (ctx) => {
    const { results, step } = stepRunner(ctx)
    for (const fix of toolFixes(ctx)) await step(fix.step, () => runToolFix(ctx, fix))
    for (const check of toolChecks(ctx)) await step(check.step, () => runToolCheck(ctx, check))
    const verdict = requireSteps(results, 'TOOL_CHECKS_FAILED', noTypescript)
    return { ...verdict, steps: results }
  },
  text: stepsText,
})
