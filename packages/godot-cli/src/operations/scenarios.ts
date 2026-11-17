import { rmSync } from 'node:fs'

import { config } from '../core/config.ts'
import { localPath, ToolError, writablePath } from '../core/context.ts'
import { define, type Context } from '../core/operations.ts'
import { engineProject, importCacheNote, ensureImportCache } from './godot.ts'
import { scenarioIteration, type ScenarioRun } from './scenario-iteration.ts'
import {
  copyRoles,
  runRender,
  scenarioInput,
  scenarioPlan,
  visibleDriver,
  type Plan,
  type ScenarioInput,
} from './scenario-plan.ts'
import { refuseAlone, refuseLostShots } from './scenario-refusals.ts'
import {
  failureSteps,
  passedRun,
  runLabel,
  scenarioTally,
  scenarioText,
  type ScenarioResults,
} from './scenario-report.ts'
import { scenarioReuse } from './scenario-reuse.ts'

/**
 * Refuses a recording that can't be played as asked: to a path it can't write, of more than one run
 * (each would write one file), of a copy the run doesn't start, or of a copy that draws nothing.
 */
function refuseVideo(ctx: Context, input: ScenarioInput, plans: readonly Plan[]): void {
  if (input.video === undefined) return
  writablePath(ctx.ws, input.video)
  if (plans.length * input.repeat > 1)
    throw new ToolError(
      'VIDEO_ONE_RUN',
      '--video records one run: give one scenario, without --repeat, or record each in turn.',
    )
  const [plan] = plans
  if (plan === undefined) throw new ToolError('INTERNAL_ERROR', 'There is no scenario to record.')
  const copy = input.videoCopy ?? 'host'
  const roles = copyRoles(plan.recipe)
  if (!roles.includes(copy))
    throw new ToolError(
      'VIDEO_NO_COPY',
      `${plan.name} starts no ${copy} copy to record: its copies are ${roles.join(', ')}.`,
    )
  const headlessClient = plan.recipe.headlessClients === true && copy !== 'host'
  if (runRender(input, plan) === 'headless' || headlessClient)
    throw new ToolError(
      'VIDEO_NEEDS_RENDER',
      `A headless copy draws nothing to record: give ${plan.name}'s ${copy} --render gpu (or software)${copy === 'host' ? '' : ', without headlessClients'}.`,
    )
}

export async function runScenarios(ctx: Context, input: ScenarioInput): Promise<unknown> {
  const network = config(ctx.ws).scenarios
  if (!network)
    throw new ToolError(
      'FEATURE_NOT_CONFIGURED',
      'Configure scenarios.manifest and scenarios.runner for this project.',
    )
  localPath(ctx.ws, network.runner, true)
  // Names given as one argument (job start "scenario run" -- "a b") are each a name.
  const given = input.names.flatMap((name) => name.split(/\s+/u).filter(Boolean))
  const names = [...new Set(given.flatMap((name) => network.suites[name] ?? [name]))]
  refuseAlone(ctx, input, names)
  const plans = names.map((name) => scenarioPlan(ctx, input, network, name))
  for (const plan of plans) if (plan.recipe.shots === true) refuseLostShots(input, plan)
  refuseVideo(ctx, input, plans)
  if (input.plan) return plans
  const reuse = scenarioReuse(ctx, input, plans)
  if (reuse.play.length === 0)
    return { runs: plans.flatMap((plan) => reuse.reused.get(plan.name) ?? []) }
  const importCache = await ensureImportCache(ctx)
  const project = engineProject(ctx, 'scenario_project')
  const runs: ScenarioRun[] = []
  try {
    const visible = reuse.play.map((plan, i) => visibleDriver(ctx.ws.root, project, plan, i))
    for (let i = 0; i < input.repeat; i++)
      for (const plan of visible)
        runs.push(await scenarioIteration(ctx, input, { network, project, plan, i }))
  } finally {
    rmSync(project, { recursive: true, force: true })
  }
  const failed = runs.filter((r) => !r.ok)
  if (failed.length > 0)
    throw new ToolError(
      'SCENARIOS_FAILED',
      `${failed.length} of ${runs.length} scenario runs failed: ${failed.map((r) => runLabel(r)).join(', ')}.${importCacheNote(importCache)}`,
      failureSteps(runs),
    )
  reuse.keep(runs)
  return {
    runs: [...reuse.reused.values(), ...runs.map((r) => passedRun(r))],
    ...(importCache ? { importCache } : {}),
  } satisfies ScenarioResults
}

define({
  name: 'scenario run',
  description:
    "Play scenarios as host and client copies in a private network, with logs and evidence in a job: registered ones by name or suite, or any driver .gd by path, before it is registered. --plan shows what would run. A copy's verdict counts its startup (a host that others join logs the profile's ready line within 60 s), any compile error (which stops the run at once), its exit status (0, before the timeout), its tally (Scenario: N checks, 0 failures) and the engine errors it logs through shutdown: a passing tally followed by a shutdown error or a leak at exit fails the run. A check scenario (a recipe not marked sweep) has the profile's check budget, scenarios.checkBudget (30 s of wall time by default; --plan shows each run's timeout and budget): its copies are stopped there and the run fails, saying to play it faster (--speed 8, a timer shortened through the game's debug commands) or mark it a sweep; a sweep, or a run given --timeout, --out or --video, is not held to it. --video PATH.mp4 records one copy (the host unless --video-copy) as an H.264 video at a fixed fps, leaving the other copies as they are, with a frame sheet labelled by time and by the moments its driver marks, for an agent, who can't watch it. A pass returns each run as the role, check count and log of each copy, and what it recorded; a failure names the failed runs, and its details give each failed run in full and each passed one as its name and check counts. A run whose options pin no seed names the seed it played (arena (seed 3845876234)), and its failure gives the replay command. A scenario that passed on this checkout's tree (every tracked and untracked file git does not ignore) with the same recipe, options and Godot binary returns that pass, naming its job, without playing, as merge's smoke suite does after yours; never for --repeat above 1, --out, --video or a recipe that takes shots, or a driver git ignores (a draft in .tmp/); fresh plays it anyway. Each copy loads the checkout's scripts as they are when it starts, not as they were when the job began: don't edit what a running job plays (job inspect and job wait warn when its sources changed). Each run takes a slot of the machine's Godot pool a copy (host, early peers, client), two a copy drawn in software (llvmpipe draws on several cores), waiting until all are free together; a run with more copies than the pool has slots takes them all, with a note. A run drawn on the GPU first takes the machine's GPU lease, which one run holds at a time across every checkout and repository, so frame times are never taken while another job draws; it waits its turn (saying which job holds it) before its timeout starts.",
  schema: scenarioInput,
  positional: ['names'],
  job: true,
  needs: { disk: true, memory: true },
  exclusive: true,
  dev: true,
  inspectOnly: (input) => input.plan,
  leaseWaitMs: (input) => input.wait * 1000,
  handler: runScenarios,
  tally: scenarioTally,
  text: scenarioText,
})
