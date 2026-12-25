import { mkdir, mkdtemp, realpath, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'

import { checkOnce, type Checking } from './check-run.ts'
import { recordOf, type RunRequest } from './describe-run.ts'
import type { Harness } from './harness.ts'
import { assertSawCondition } from './load-condition.ts'
import { AGENT_TIMEOUT_MS, runAgent, type RunContext } from './run-agent.ts'
import {
  type Ending,
  endingOf,
  type HostState,
  type Run,
  RUN_WORK_PREFIX,
  writeRun,
} from './run-record.ts'
import { diffSince, prepareRunClone } from './worktree.ts'

/** What a run's checks reach. */
type CheckingContext = Checking['context']

/** What a recorded run reaches outside itself. */
export interface RecordedContext extends RunContext, CheckingContext {
  /** Says which machine this is and how busy it is now. */
  readonly host: () => HostState
}

/**
 * Runs a fixture once: clones its repo at the pinned commit into a temporary folder outside
 * any repo, cut loose from the fixture and stripped of the repo's own skills, runs the harness
 * there, sealed off from the rest of the machine where it can be, in a sandbox HOME built from
 * the condition with the fixture's stub tools, writes the run folder, and runs the fixture's
 * checks on a full run's diff, recording what they found there. The clone and sandbox are deleted
 * afterwards.
 *
 * @param request - What to run.
 * @param context - Commands, clock, parent environment, seal and the machine's load.
 * @returns The run folder (`<runsDir>/<fixture>/<startedAt>-<harness>-<condition>`), what it holds and how
 * the run ended.
 * @throws EvalsError when there is no credential, git fails, a trigger run's harness has no turn
 * limit (`no-turn-limit`), or the harness would load or did load
 * skills its condition doesn't hold (`stray-skills`) or lack one it does (`missing-skills`),
 * checked before the agent starts where the harness can list them and again after; an agent that
 * fails is recorded, not thrown. Checks that can't run throw too, once the run is recorded.
 */
export async function runFixture(
  request: RunRequest,
  context: RecordedContext,
): Promise<{ readonly dir: string; readonly run: Run; readonly ending: Ending }> {
  const { fixture, condition, harness, tier, effort, runsDir, maxTurns } = request
  const startedAt = context.now().toISOString()
  const { load: start, ...host } = context.host()
  const work = await realpath(await mkdtemp(join(tmpdir(), RUN_WORK_PREFIX)))
  try {
    const cwd = join(work, 'repo')
    const strippedSkillDirs = await prepareRunClone(fixture, cwd, context.exec)
    const outcome = await runAgent(
      {
        harness,
        condition,
        request: { prompt: fixture.prompt, model: harness.models[tier], effort },
        cwd,
        bin: fixture.bin,
        homeDir: join(work, 'home'),
        timeoutMs: AGENT_TIMEOUT_MS,
        maxTurns,
        listSkillsFirst: true,
        sealing: { seal: context.seal, tmpDir: join(work, 'tmp') },
      },
      context,
    )
    assertSawCondition(condition, outcome.transcript.visibleSkills)
    const machine = { ...host, load: { start, end: context.host().load } }
    const run: Run = {
      record: recordOf(request, { startedAt, machine, strippedSkillDirs, outcome }),
      activation: outcome.activation,
      transcript: outcome.result.stdout,
      stderr: outcome.result.stderr,
      diff: await diffSince(cwd, fixture.commit, context.exec),
    }
    const name = `${startedAt.replaceAll(':', '-')}-${harness.name}-${condition.name}`
    const dir = join(runsDir, fixture.name, name)
    await mkdir(join(runsDir, fixture.name), { recursive: true })
    await writeRun(dir, run)
    if (maxTurns === undefined) {
      const { record, diff } = run
      const { registration } = record
      await checkOnce(fixture, { dir, diff, record, checks: [] }, { registration, context })
    }
    return { dir, run, ending: endingOf(run.record) }
  } finally {
    await rm(work, { recursive: true, force: true })
  }
}

/**
 * Says whether runs on this machine are sealed, without running an agent.
 *
 * @param harness - The harness.
 * @param context - Commands, parent environment and seal.
 * @returns Why they aren't, or null when they are.
 */
export async function whyUnsealed(
  harness: Harness,
  context: Pick<RunContext, 'exec' | 'parentEnv' | 'seal'>,
): Promise<string | null> {
  const [program] = harness.command({ prompt: '', model: '', effort: 'low' })
  const env = Object.fromEntries(
    Object.entries(context.parentEnv).flatMap(([name, value]) =>
      value === undefined ? [] : [[name, value] as const],
    ),
  )
  const work = await realpath(await mkdtemp(join(tmpdir(), RUN_WORK_PREFIX)))
  try {
    const [cwd, tmpDir] = [join(work, 'repo'), join(work, 'tmp')]
    await Promise.all([mkdir(cwd), mkdir(tmpDir)])
    const sealing = await context.seal({ folders: [cwd], tmpDir, env, program, exec: context.exec })
    return 'refusal' in sealing ? sealing.refusal : null
  } finally {
    await rm(work, { recursive: true, force: true })
  }
}
