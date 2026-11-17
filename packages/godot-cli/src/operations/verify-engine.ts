import type { Context } from '../core/operations.ts'
import { requireSetup } from '../core/setup-state.ts'
import { bareLoad } from './bare-load.ts'
import { importProject } from './godot.ts'
import { refreshStaleImports } from './import-cache-refresh.ts'
import { skipsEngine } from './staged.ts'
import type { StepRunner } from './steps.ts'
import { typeCheck } from './type-check.ts'

/**
 * The gate's steps that run Godot, after the import cache; a stale cache fails every engine step on
 * the same classes or assets, so its one plain error says why. No test or scenario plays here:
 * those run on demand (test, scenario run), and the smoke suite before a branch lands (merge).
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
 */
export function requireEngineSetup(
  ctx: Context,
  input: Readonly<{ noGodot: boolean; staged: boolean }>,
): void {
  if (!skipsEngine(ctx.ws, input)) requireSetup(ctx.ws)
}
