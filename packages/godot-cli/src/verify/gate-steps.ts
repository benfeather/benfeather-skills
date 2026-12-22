import { projectScripts, selectFiles } from '../checks/checks.ts'
import type { Context } from '../core/operations.ts'
import { formatPaths } from '../format/format.ts'
import { runScenarios } from '../scenario/scenarios.ts'
import { engineSteps } from './engine.ts'
import type { GateInput } from './gate-input.ts'
import { pickedSteps, projectSteps } from './project-steps.ts'
import { sourceSteps } from './source.ts'
import { checkedFiles, skipsEngine } from './staged.ts'
import type { StepRunner, stepRunner } from './steps.ts'

/**
 * Runs the gate's steps in the context's checkout, keeping each result in the runner: format, with
 * lint and the policies, the project's steps and the engine's at once, then the scenarios named.
 * @param ctx - The operation's context.
 * @param runner - The runner.
 * @param input - The input.
 */
export async function gateSteps(
  ctx: Context,
  runner: Pick<ReturnType<typeof stepRunner>, 'step' | 'together'>,
  input: GateInput,
): Promise<void> {
  const { step, together } = runner
  const noGodot = skipsEngine(ctx.ws, input)
  const gd = projectScripts(selectFiles(ctx.ws, input))
  const checked = checkedFiles(ctx.ws, input)
  // The format check, lint, the policies and the project's steps read files Godot never
  // writes, so they run while Godot imports, type-checks and loads; the report lists them first.
  await together([
    async (branch) => {
      await branch('format', () => formatPaths(ctx, checked, true))
    },
    (branch) => sourceSteps(ctx, branch, projectScripts(checked)),
    (branch) => projectSteps(ctx, branch, pickedSteps(ctx.ws, input)),
    ...(noGodot ? [] : [(branch: StepRunner) => engineSteps(ctx, branch, gd)]),
  ])
  if (input.scenarios.length > 0)
    await step('scenarios', () =>
      runScenarios(ctx, {
        names: input.scenarios,
        godotArgs: [],
        forward: [],
        repeat: 1,
        port: 0,
        plan: false,
        wait: 0,
        fresh: input.fresh,
        overwrite: false,
      }),
    )
}
