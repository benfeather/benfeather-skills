import { withGpuTurn } from '../core/gpu-turn.ts'
import { define, type Context } from '../core/operations.ts'
import { ensureImportCache } from '../engine/godot.ts'
import { stepFps, type Pacing } from './pacing.ts'
import { scenarioInput, scenarioPlan, runRender, type Plan, type ScenarioInput } from './plan.ts'
import { playScenarios, type IterationTurn } from './play.ts'
import {
  refuseAlone,
  refuseCheckOut,
  refuseLostShots,
  refuseVideo,
  scenarioNetwork,
} from './refusals.ts'
import { scenarioTally, scenarioText } from './report.ts'
import { scenarioReuse } from './reuse.ts'
import { scopeShotFolder, shotFolderStems } from './shot-folder.ts'

/** The plan with the step its copies take under `pacing` (pacing.ts), if they step. */
function pacedPlan(plan: Plan, input: ScenarioInput, pacing: Pacing | undefined): Plan {
  const fps = stepFps(pacing, plan.recipe, runRender(input, plan), input.godotArgs)
  return fps === undefined ? plan : { ...plan, stepFps: fps }
}

/**
 * The scenarios `input` names (a suite's each), planned on the checkout's tree as it is now, with
 * the network they share and their shot folder stems; a plan the run can't keep is refused.
 */
function planScenarios(ctx: Context, input: ScenarioInput, started: number) {
  const network = scenarioNetwork(ctx)
  // Names given as one argument (job start "scenario run" -- "a b") are each a name.
  const given = input.names.flatMap((name) => name.split(/\s+/u).filter(Boolean))
  const names = [...new Set(given.flatMap((name) => network.suites[name] ?? [name]))]
  refuseAlone(ctx, input, names)
  const plans = names.map((name) =>
    pacedPlan(scenarioPlan(ctx, input, network, { name, started }), input, network.pacing),
  )
  for (const plan of plans)
    if (plan.recipe.shots === true) refuseLostShots(input, plan)
    else refuseCheckOut(plan)
  refuseVideo(ctx, input, plans)
  return { network, plans, stems: shotFolderStems(input, names) }
}

/**
 * Plays the scenarios `input` names, or returns each one's pass when this tree already passed it
 * (scenarioReuse), or only their plans for --plan. A run drawn on the GPU waits for it in one GPU
 * turn (withGpuTurn), its checkout lease set down meanwhile, then plans, keys its passes and plays
 * on the tree it took back, through the import and every iteration.
 */
export async function runScenarios(ctx: Context, input: ScenarioInput): Promise<unknown> {
  const started = Date.now()
  const before = planScenarios(ctx, input, started)
  const { plans, stems } = before
  if (input.plan) return plans.map((plan) => scopeShotFolder(ctx.ws, plan, stems.get(plan.name), 0))
  const reuse = scenarioReuse(ctx, input, plans)
  if (reuse.play.length === 0)
    return { runs: plans.flatMap((plan) => reuse.reused.get(plan.name) ?? []) }
  const onCard = reuse.play.filter((plan) => runRender(input, plan) === 'gpu')
  // More than one drawn play takes the GPU for each in turn, so a long list or --repeat never keeps
  // the card from every other checkout's runs for its whole length.
  if (onCard.length * input.repeat > 1)
    return playScenarios(ctx, input, { ...before, reuse }, eachInTurn(ctx, input))
  const render = onCard.length > 0 ? 'gpu' : 'none'
  const timed = onCard.some((plan) => plan.recipe.timed === true)
  const played = await withGpuTurn(ctx, render, { ...ctx, timed }, (gpuEnv) => {
    const drawn = { ...ctx, env: { ...ctx.env, ...gpuEnv } }
    // The tree may have changed while the lease was set down: plan and key on it as it is now.
    if (render !== 'gpu') return playScenarios(drawn, input, { ...before, reuse })
    const now = planScenarios(drawn, input, started)
    return playScenarios(drawn, input, { ...now, reuse: scenarioReuse(drawn, input, now.plans) })
  })
  return played
}

/**
 * A drawn iteration's own GPU turn (a headless one plays at once): its checkout lease set down
 * while it waits, then the import cache refreshed for the tree it took back.
 */
function eachInTurn(ctx: Context, input: ScenarioInput): IterationTurn {
  return (plan, play) => {
    if (runRender(input, plan) !== 'gpu') return play(ctx)
    const options = { ...ctx, timed: plan.recipe.timed === true }
    return withGpuTurn(ctx, 'gpu', options, async (gpuEnv) => {
      const drawn = { ...ctx, env: { ...ctx.env, ...gpuEnv } }
      await ensureImportCache(drawn)
      return play(drawn)
    })
  }
}

define({
  name: 'scenario run',
  description:
    "Play scenarios as host and client copies in a private network, with logs and evidence in a job: registered ones by name or suite, or any driver .gd by path, before it is registered. --plan shows what would run. A driver's log lines are its contract: Scenario: PASS <check> and Scenario: FAIL <check> for each check, Scenario: <what>, at <T> s for each wait met, both steps, Scenario: a hitch of <N> ms, at <T> s for a frame that took N ms, and the tally. A copy's verdict counts its startup (a host that others join logs the profile's ready line within 60 s), any compile error (which stops the run at once), its exit status (0, before the timeout), its tally (Scenario: N checks, 0 failures) and the engine errors it logs through shutdown: a passing tally followed by a shutdown error or a leak at exit fails the run. A scenario that takes shots (its recipe marked shots) draws on the GPU and, given neither --out nor --video, saves them in .tmp/scenarios/NAME/STAMP/, which its result names; a check scenario (a registered recipe marked neither shots nor sweep) plays headless and refuses --out (OUT_ON_CHECK), which would draw it in software until it ran out of memory. --alone plays only the host, for a recipe marked alone: true or a driver path; a recipe marked alone: false refuses it (SCENARIO_NEEDS_COPIES), as its host would wait for peers that never start (scenario list shows each recipe's alone and where its shots go). A check scenario has the profile's check budget, scenarios.checkBudget (30 s of wall time by default; --plan shows each run's timeout and budget): its copies are stopped there and the run fails, saying to play it faster (--speed 8, a timer shortened through the game's debug commands) or mark it a sweep; a sweep, or a run given --timeout, --out or --video, is not held to it. --video PATH.mp4 records one copy (the host unless --video-copy) as an H.264 video at a fixed fps, leaving the other copies as they are, with a frame sheet labelled by time and by the moments its driver marks, for an agent, who can't watch it. A pass returns each run as the role, check count and log of each copy, and what it recorded; a failure names the failed runs, and its details give each failed run in full and each passed one as its name, check counts and shot folder when it has one. A run whose options pin no seed names the seed it played (arena (seed 3845876234)), and its failure gives the replay command. A scenario that passed on this checkout's tree (every tracked and untracked file git does not ignore) with the same recipe, options and Godot binary returns that pass, naming its job, without playing, as merge's smoke suite does after yours; never for --repeat above 1, --out, --video or a recipe that takes shots, or a driver git ignores (a draft in .tmp/); fresh plays it anyway. Each copy loads the checkout's scripts as they are when it starts, not as they were when the job began: don't edit what a running job plays (job inspect and job wait warn when its sources changed). Each run takes a slot of the machine's Godot pool a copy (host, early peers, client), two a copy drawn in software (llvmpipe draws on several cores), waiting until all are free together (as long as wait, saying who holds them each minute and when they change, then failing RESOURCE_BUSY naming them); a run with more copies than the pool has slots takes them all, with a note. A run drawn on the GPU first takes the machine's GPU lease, shared across every checkout and repository: one of its two slots, so two runs that make pictures draw at once, or both when a scenario it plays is timed (its recipe, or --timed), so frame times are never taken while another job draws; it waits its turn (saying which job holds it and how many launches are queued before it) before its timeout starts, with its checkout lease set down meanwhile so the checkout's commits and gate still run, then takes it back ahead of the checkout's queue. A run with one drawn play holds both through the import and the play, keying a pass on the tree as it was then; a run with more (several drawn scenarios, or --repeat) takes a GPU turn for each drawn play, giving the card back between them so other checkouts' runs interleave, and keeps a pass only if the tree it ended on is the one it began on. That wait can outlast a shell's foreground timeout, which kills the run and loses its place: start a drawn run with job start, which waits its turn however long, and follow it with job wait.",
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
