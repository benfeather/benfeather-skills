import { define, type Context } from '../core/operations.ts'
import { verdictLine } from '../verdict/verdict-line.ts'
import { stepFps, type Pacing } from './pacing.ts'
import { scenarioInput, scenarioPlan, runRender, type Plan, type ScenarioInput } from './plan.ts'
import { judgedPlay, playScenarios, type Played } from './play.ts'
import {
  refuseAlone,
  refuseCheckOut,
  refuseLostShots,
  refuseVideo,
  scenarioNetwork,
} from './refusals.ts'
import { scenarioText, type ScenarioResults } from './report.ts'
import { scenarioReuse } from './reuse.ts'
import { scenariosToPlay } from './run-selection.ts'
import { scopeShotFolder, shotFolderStems } from './shot-folder.ts'
import { eachInTurn } from './turns.ts'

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
    else refuseCheckOut(input, plan)
  refuseVideo(ctx, input, plans)
  return { network, plans, stems: shotFolderStems(input, names) }
}

/** The plans of the scenarios `input` names, for --plan: each with its shot folder. */
function scenarioPlans(ctx: Context, input: ScenarioInput): unknown[] {
  const { plans, stems } = planScenarios(ctx, input, Date.now())
  return plans.map((plan) => scopeShotFolder(ctx.ws, plan, stems.get(plan.name), 0))
}

/**
 * Plays the scenarios `input` names, or returns each one's pass when this tree already passed it
 * (scenarioReuse). Each drawn play waits for a GPU turn of its own (turns.ts), its checkout lease
 * set down meanwhile; a headless play runs without one.
 */
function playNamed(ctx: Context, input: ScenarioInput): Promise<Played> {
  const started = Date.now()
  const before = planScenarios(ctx, input, started)
  const reuse = scenarioReuse(ctx, input, before.plans)
  // Each drawn play takes the GPU for itself (turns.ts), and a headless one plays without it.
  const drawn = reuse.play.some((plan) => runRender(input, plan) === 'gpu')
  const replan = (now: Context, name: string) =>
    pacedPlan(
      scenarioPlan(now, input, scenarioNetwork(now), { name, started }),
      input,
      before.network.pacing,
    )
  return playScenarios(
    ctx,
    input,
    { ...before, reuse },
    drawn ? eachInTurn(ctx, input, replan) : undefined,
  )
}

/**
 * Plays the scenarios `input` names and judges them (judgedPlay), as verify's scenarios step does.
 *
 * @throws SCENARIOS_FAILED carrying the verdict, for a failed run or one that played nothing
 */
export async function runScenarios(ctx: Context, input: ScenarioInput): Promise<ScenarioResults> {
  return judgedPlay(await playNamed(ctx, input))
}

define({
  name: 'scenario run',
  description:
    "Play scenarios as host and client copies in a private network, with logs and evidence in a job: registered ones by name or suite, or any driver .gd by path, before it is registered. --plan shows what would run. --changed or --since REF plays the check scenarios scenario affected names for that change, chosen as the run starts (job start \"scenario run\" -- --since master plays them in the background, past a shell's timeout); none affected stands as nothing ran, saying why, while a run named to play scenarios of which none played fails. A driver's log lines are its contract: Scenario: PASS <check> and Scenario: FAIL <check> for each check, Scenario: <what>, at <T> s for each wait met, both steps, Scenario: a hitch of <N> ms, at <T> s for a frame that took N ms, and the tally. A copy's verdict counts its startup (a host that others join logs the profile's ready line within 60 s), any compile error (which stops the run at once), its exit status (0, before the timeout), its tally (Scenario: N checks, 0 failures, N at least 1: a copy that ran no check fails) and the engine errors it logs through shutdown: a passing tally followed by a shutdown error or a leak at exit fails the run. A scenario that takes shots (its recipe marked shots) draws on the GPU and, given neither --out nor --video, saves them in .tmp/scenarios/NAME/STAMP/, which its result names; it refuses headless (SCENARIO_NEEDS_RENDER) unless given --no-shots, which plays it headless, saves no shots and warns so on each run. A check scenario (a registered recipe marked neither shots nor sweep) plays headless and takes --out only drawn on the GPU (--render gpu): else it refuses it (OUT_ON_CHECK), as headless it draws no shots and in software, the default with --out, it runs out of memory. --alone plays only the host, for a recipe marked alone: true or a driver path; a recipe marked alone: false refuses it (SCENARIO_NEEDS_COPIES), as its host would wait for peers that never start (scenario list shows each recipe's alone and where its shots go). A check scenario has the profile's check budget, scenarios.checkBudget (30 s of wall time by default; --plan shows each run's timeout and budget): its copies are stopped there and the run fails, saying to play it faster (--speed 8, a timer shortened through the game's debug commands) or mark it a sweep; a sweep, or a run given --timeout, --out or --video, is not held to it. --video PATH.mp4 records one copy (the host unless --video-copy) as an H.264 video at a fixed fps, leaving the other copies as they are, with a frame sheet labelled by time and by the moments its driver marks, for an agent, who can't watch it. A pass returns each run as the role, check count and log of each copy, what it recorded, and its memory (peakGB, the most one of its processes held resident, and limitGB, the per-process limit it ran under; scenario list shows the recent peak); each run is a case of the run's verdict, and a failure gives its tally line, then the first 10 failed runs, each with what failed, its copies' failing lines and logs and the command that replays it, and counts the rest (--json lists every run). A run whose options pin no seed names the seed it played (arena (seed 3845876234)), and its replay command plays that seed. A scenario that passed on this checkout's tree (every tracked and untracked file git does not ignore) with the same recipe, options and Godot binary returns that pass, naming its job, without playing, as merge's smoke suite does after yours; never for --repeat above 1, --out, --video or a recipe that takes shots, or a driver git ignores (a draft in .tmp/); fresh plays it anyway. Each copy loads the checkout's scripts as they are when it starts, not as they were when the job began: don't edit what a running job plays (job inspect and job wait warn when its sources changed). Each run takes a slot of the machine's Godot pool a copy (host, early peers, client), two a copy drawn in software (llvmpipe draws on several cores), waiting until all are free together (as long as wait, saying who holds them each minute and when they change, then failing RESOURCE_BUSY naming them); a run with more copies than the pool has slots takes them all, with a note. A run drawn on the GPU first takes the machine's GPU lease, shared across every checkout and repository: one of its slots (as many as the card's memory holds drawn runs, GODOT_DEV_GPU_SLOTS to override), so runs that make pictures draw at once, or all of them when a scenario it plays is timed (its recipe, or --timed), so frame times are never taken while another job draws; it waits its turn (saying which job holds it and how many launches are queued before it) before its timeout starts, with its checkout lease set down meanwhile so the checkout's commits and gate still run, then takes it back ahead of the checkout's queue. Each drawn play takes a GPU turn of its own, giving the card back after it so other checkouts' runs interleave, and a headless play in the same run plays without it; a recording is encoded after its play's turn. A play whose tree changed while it waited is planned again and plays a private project rebuilt on the tree as it is (one that became timed takes the whole lease first), and the run keeps a pass only if the tree it ended on is the one it began on. That wait can outlast a shell's foreground timeout, which kills the run and loses its place: start a drawn run with job start, which waits its turn however long, and follow it with job wait.",
  schema: scenarioInput,
  positional: ['names'],
  job: true,
  readsMarkdown: false,
  needs: { disk: true, memory: true },
  exclusive: true,
  dev: true,
  inspectOnly: (input) => input.plan,
  leaseWaitMs: (input) => input.wait * 1000,
  handler: async (ctx, input) => {
    const toPlay = scenariosToPlay(ctx, input)
    if ('none' in toPlay) return input.plan ? [] : judgedPlay({ runs: [], reused: [] }, toPlay.none)
    const named = { ...input, names: toPlay.names }
    return input.plan ? scenarioPlans(ctx, named) : runScenarios(ctx, named)
  },
  tally: verdictLine,
  text: scenarioText,
})
