import { requireSuccess, run } from 'dev-runtime'

import { config } from '../core/config.ts'
import { type Context, jobOf } from '../core/operations.ts'
import { policySteps } from './policies.ts'
import type { StepRunner } from './steps.ts'

/** The gate's lint step: the given GDScript files. */
export async function lintScripts(ctx: Context, gd: readonly string[]): Promise<void> {
  const profile = config(ctx.ws)
  if (gd.length > 0)
    requireSuccess(
      await run([...profile.format.lint, ...gd], {
        cwd: ctx.ws.root,
        env: ctx.env,
        signal: ctx.signal,
        log: jobOf(ctx).log('gdscript_lint'),
      }),
    )
}

/** The gate's steps before Godot: lint, then the policies, those of a commit's gate when staged. */
export async function sourceSteps(
  ctx: Context,
  step: StepRunner,
  { gd, staged }: Readonly<{ gd: readonly string[]; staged: boolean }>,
): Promise<void> {
  await step('lint', () => lintScripts(ctx, gd))
  for (const { name, action } of policySteps(ctx, staged)) await step(name, action)
}
