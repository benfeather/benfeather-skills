import { requireSuccess, run } from '@benfeather-skills/engine-runtime'

import { config } from '../core/config.ts'
import { type Context, jobOf } from '../core/operations.ts'
import { policySteps } from './policies.ts'
import type { StepRunner } from './steps.ts'

/**
 * The gate's lint step: the given GDScript files.
 * @param ctx - The operation's context.
 * @param gd - The GDScript files.
 */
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

/**
 * The gate's steps before Godot: lint the given GDScript files, then the policies.
 * @param ctx - The operation's context.
 * @param step - The step.
 * @param gd - The GDScript files.
 */
export async function sourceSteps(
  ctx: Context,
  step: StepRunner,
  gd: readonly string[],
): Promise<void> {
  await step('lint', () => lintScripts(ctx, gd))
  // oxlint-disable-next-line eslint/no-await-in-loop -- the gate's steps run one at a time, in order
  for (const { name, action } of policySteps(ctx)) await step(name, action)
}
