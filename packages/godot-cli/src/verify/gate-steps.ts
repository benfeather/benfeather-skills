import { projectScripts, selectFiles } from '../checks/checks.ts'
import type { Context } from '../core/operations.ts'
import { formatPaths } from '../format/format.ts'
import { runScenarios } from '../scenario/scenarios.ts'
import { engineSteps } from './engine.ts'
import { pickedSteps, projectSteps } from './project-steps.ts'
import { gateToolChecks, sourceSteps } from './source.ts'
import { checkedFiles, skipsEngine } from './staged.ts'
import type { StepRunner, stepRunner } from './steps.ts'

/** The verify options that pick and shape the gate's steps. */
export type GateInput = Readonly<{
  files: readonly string[]
  changed: boolean
  since?: string | undefined
  noGodot: boolean
  staged: boolean
  scenarios: readonly string[]
  fresh: boolean
}>

/**
 * Runs the gate's steps in the context's checkout, keeping each result in the runner: format, then
 * lint and the toolkit's checks, the project's steps and the engine's at once, then the scenarios
 * named.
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
  await step('format', () => formatPaths(ctx, checked, true))
  // Lint, the toolkit's checks, the policies and the project's steps read files Godot never
  // writes, so they run while Godot imports, type-checks and loads; the report lists them first.
  await together([
    (branch) =>
      sourceSteps(ctx, branch, {
        gd: projectScripts(checked),
        checks: gateToolChecks(ctx, input, noGodot),
        staged: input.staged,
      }),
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
