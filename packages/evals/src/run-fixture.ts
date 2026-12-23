import { mkdir, mkdtemp, realpath, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'

import type { Effort, Harness, Tier } from './harness.ts'
import { assertSawCondition, type Condition } from './load-condition.ts'
import type { Fixture } from './load-fixture.ts'
import { registrationOf } from './registration.ts'
import { AGENT_TIMEOUT_MS, runAgent, type RunContext } from './run-agent.ts'
import { type Run, RUN_WORK_PREFIX, type RunRecord, writeRun } from './run-record.ts'
import { diffSince, prepareRunClone } from './worktree.ts'

/** One replicate: a fixture under a condition, in a harness, on a tier and effort. */
export interface RunRequest {
  readonly fixture: Fixture
  readonly condition: Condition
  readonly harness: Harness
  readonly tier: Tier
  readonly effort: Effort
  /** Where run folders go, one subfolder per fixture. */
  readonly runsDir: string
}

/**
 * What a run records of its condition.
 *
 * @param condition - The condition.
 * @returns Its part of the run's record.
 */
function conditionFacts(
  condition: Condition,
): Pick<RunRecord, 'condition' | 'skills' | 'words' | 'revisions' | 'instructions'> {
  const { name, skills, words, revisions, instructions } = condition
  return { condition: name, skills, words, revisions, instructions }
}

/**
 * Runs a fixture once: clones its repo at the pinned commit into a temporary folder outside
 * any repo, cut loose from the fixture and stripped of the repo's own skills, runs the harness
 * there, sealed off from the rest of the machine where it can be, in a sandbox HOME built from
 * the condition with the fixture's stub tools, and writes
 * the run folder. The clone and sandbox are deleted afterwards.
 *
 * @param request - What to run.
 * @param context - Commands, clock, parent environment and seal.
 * @returns The run folder (`<runsDir>/<fixture>/<startedAt>-<harness>-<condition>`) and what it holds.
 * @throws EvalsError when there is no credential, git fails, or the harness would load or did load
 * skills its condition doesn't hold (`stray-skills`) or lack one it does (`missing-skills`),
 * checked before the agent starts where the harness can list them and again after; an agent that
 * fails is recorded, not thrown.
 */
export async function runFixture(
  request: RunRequest,
  context: RunContext,
): Promise<{ readonly dir: string; readonly run: Run }> {
  const { fixture, condition, harness, tier, effort, runsDir } = request
  const startedAt = context.now().toISOString()
  const model = harness.models[tier]
  const work = await realpath(await mkdtemp(join(tmpdir(), RUN_WORK_PREFIX)))
  try {
    const cwd = join(work, 'repo')
    const strippedSkillDirs = await prepareRunClone(fixture, cwd, context.exec)
    const { result, durationMs, transcript, activation, sealRefusal } = await runAgent(
      {
        harness,
        condition,
        request: { prompt: fixture.prompt, model, effort },
        cwd,
        bin: fixture.bin,
        homeDir: join(work, 'home'),
        timeoutMs: AGENT_TIMEOUT_MS,
        listSkillsFirst: true,
        sealing: { seal: context.seal, tmpDir: join(work, 'tmp') },
      },
      context,
    )
    assertSawCondition(condition, transcript.visibleSkills)
    const run: Run = {
      record: {
        fixture: fixture.name,
        commit: fixture.commit,
        ...conditionFacts(condition),
        harness: harness.name,
        tier,
        model,
        effort,
        startedAt,
        durationMs,
        exitCode: result.exitCode,
        strippedSkillDirs,
        ...transcript,
        sealed: sealRefusal === null,
        sealRefusal,
        registration: registrationOf(fixture),
      },
      activation,
      transcript: result.stdout,
      stderr: result.stderr,
      diff: await diffSince(cwd, fixture.commit, context.exec),
    }
    const name = `${startedAt.replaceAll(':', '-')}-${harness.name}-${condition.name}`
    const dir = join(runsDir, fixture.name, name)
    await mkdir(join(runsDir, fixture.name), { recursive: true })
    await writeRun(dir, run)
    return { dir, run }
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
