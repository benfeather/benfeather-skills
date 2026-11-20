import { requireSuccess, run } from 'dev-runtime'

import { runToolCheck, type ToolCheck, toolChecks } from '../checks/analysis.ts'
import { assertOptions } from '../checks/options.ts'
import { assertGameClock } from '../checks/wall-clock.ts'
import { config } from '../core/config.ts'
import { type Context, jobOf } from '../core/operations.ts'
import { policySteps } from './policies.ts'
import { skipsToolkit } from './staged.ts'
import type { StepRunner } from './steps.ts'

/**
 * The gate's lint step: the given GDScript files, their wall-clock reads when the profile keeps
 * folders to the game's clock, then the game options when the profile checks them.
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
  assertGameClock(ctx.ws, gd)
  if (profile.options) assertOptions(ctx.ws)
}

/**
 * The toolkit's checks the gate runs: none when the files it is given, or a staged commit, leave
 * the toolkit alone; with every core for its tests when the gate runs no Godot beside them.
 */
export function gateToolChecks(
  ctx: Context,
  input: Readonly<{ staged: boolean; files: readonly string[] }>,
  noGodot = false,
): ToolCheck[] {
  if (skipsToolkit(ctx.ws, input)) return []
  return toolChecks(ctx, noGodot ? 'alone' : 'godot')
}

/**
 * The gate's steps before Godot: lint, the given toolkit checks, then the policies, those of a
 * commit's gate when staged.
 */
export async function sourceSteps(
  ctx: Context,
  step: StepRunner,
  {
    gd,
    checks,
    staged,
  }: Readonly<{ gd: readonly string[]; checks: readonly ToolCheck[]; staged: boolean }>,
): Promise<void> {
  await step('lint', () => lintScripts(ctx, gd))
  for (const check of checks) await step(check.step, () => runToolCheck(ctx, check))
  for (const { name, action } of policySteps(ctx, staged)) await step(name, action)
}
