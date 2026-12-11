import { bareLoad } from '../checks/bare-load.ts'
import { typeCheck } from '../checks/type-check.ts'
import type { Context } from '../core/operations.ts'
import { importProject } from '../engine/godot.ts'
import { refreshStaleImports } from '../import/cache-refresh.ts'
import { requireSetup } from '../setup/state.ts'
import { skipsEngine } from './staged.ts'
import type { StepRunner } from './steps.ts'

/**
 * The gate's steps that run Godot, after the import cache; a stale cache fails every engine step on
 * the same classes or assets, so its one plain error says why. No test or scenario plays here:
 * those run on demand (test, scenario run), and the smoke suite before a branch lands (merge).
 * @param ctx - The operation's context.
 * @param step - The step.
 * @param gd - The GDScript files.
 */
export async function engineSteps(
  ctx: Context,
  step: StepRunner,
  gd: readonly string[],
): Promise<void> {
  if (!(await step('import_cache', () => refreshStaleImports(ctx)))) return
  await step('import', () => importProject(ctx))
  await step('types', () => typeCheck(ctx, [...gd]))
  await step('bare_load', () => bareLoad(ctx, []))
}

/**
 * Refuses a gate whose engine steps would import a checkout setup hasn't readied (requireSetup),
 * before any step runs.
 * @param ctx - The operation's context.
 * @param input - The input.
 */
export function requireEngineSetup(
  ctx: Context,
  input: Readonly<{ noGodot: boolean; staged: boolean }>,
): void {
  if (!skipsEngine(ctx.ws, input)) requireSetup(ctx.ws)
}
