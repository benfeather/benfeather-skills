// Which of the project's own gate steps a verify runs, and running one as a step.

import { relative } from 'node:path'

import { requireSuccess, type Workspace } from '@benfeather-skills/engine-runtime'

import { localPath } from '../core/context.ts'
import type { Context } from '../core/operations.ts'
import { commitPaths } from './staged.ts'
import type { StepRunner } from './steps.ts'
import { type VerifyStep, verifySteps } from './verify-steps.ts'

/**
 * The project steps this verify runs: every one, unless files are named or a commit is staged, when
 * only those whose `when` matches one of those paths (the commit's, commitPaths).
 * @param ws - The checkout.
 * @param input - The input.
 * @returns The project steps this verify runs.
 */
export function pickedSteps(
  ws: Workspace,
  input: Readonly<{ staged: boolean; files: readonly string[] }>,
): readonly VerifyStep[] {
  const named = input.files.map((path) => relative(ws.root, localPath(ws, path)))
  const paths = named.length > 0 ? named : input.staged ? commitPaths(ws) : undefined
  if (paths === undefined) return verifySteps()
  return verifySteps().filter(({ when }) => {
    const globs = when.map((pattern) => new Bun.Glob(pattern))
    return paths.some((path) => globs.some((glob) => glob.match(path)))
  })
}

/**
 * Runs the given project steps in order, each failing on a throw or an unsuccessful process.
 * @param ctx - The operation's context.
 * @param step - The step.
 * @param picked - What was picked.
 */
export async function projectSteps(
  ctx: Context,
  step: StepRunner,
  picked: readonly VerifyStep[],
): Promise<void> {
  for (const { name, run } of picked)
    // oxlint-disable-next-line eslint/no-await-in-loop -- the gate's steps run one at a time, in order
    await step(name, async () => {
      const result = await run(ctx)
      if (result !== undefined) requireSuccess(result)
      return null
    })
}
