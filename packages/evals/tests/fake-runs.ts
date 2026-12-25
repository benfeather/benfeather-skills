import { mkdir } from 'node:fs/promises'
import { join } from 'node:path'

import type { Activation } from '../src/activation-log.ts'
import type { Fixture } from '../src/load-fixture.ts'
import { registrationOf } from '../src/registration.ts'
import { type RunRecord, writeRun } from '../src/run-record.ts'
import { EMPTY_TRANSCRIPT } from '../src/transcript.ts'

/** A run to record: its condition and change, the rest defaulted. */
export interface FakeRun {
  readonly condition: string
  readonly diff: string
  readonly harness?: string
  readonly skills?: readonly string[]
  readonly words?: number
  readonly turns?: number
  /** What its agent cost in dollars; not reported by default. */
  readonly costUsd?: number
  /** How its agent exited; 0 by default. */
  readonly exitCode?: number
  /** Its user-level instructions; none by default. */
  readonly instructions?: string
  /** Its activation log; by default it opened each of its skills. */
  readonly activation?: readonly Activation[]
  /** The turns it was given, for a trigger run; a full run by default. */
  readonly maxTurns?: number
  /** What its harness printed; nothing by default. */
  readonly transcript?: string
}

/**
 * Writes run folders as `evals run` would, under the fixture's registration, without running
 * an agent. Each starts a second after the one before.
 *
 * @param runsDir - Where run folders go, one subfolder per fixture.
 * @param fixture - The fixture they ran.
 * @param runs - What each run did.
 * @param firstSecond - When the first starts, for runs that join others in the folder.
 */
export async function writeFakeRuns(
  runsDir: string,
  fixture: Fixture,
  runs: readonly FakeRun[],
  firstSecond = 0,
): Promise<void> {
  await mkdir(join(runsDir, fixture.name), { recursive: true })
  await Promise.all(
    runs.map(async (run, index) => {
      const { condition, diff, harness = 'fake', skills = [], words = 0, turns = 3 } = run
      const startedAt = new Date(Date.UTC(2026, 11, 7, 0, 0, firstSecond + index)).toISOString()
      const record: RunRecord = {
        ...EMPTY_TRANSCRIPT,
        fixture: fixture.name,
        commit: fixture.commit,
        condition,
        revisions: {},
        instructions: run.instructions ?? '',
        skills,
        words,
        strippedSkillDirs: [],
        sealed: true,
        sealRefusal: null,
        harness,
        tier: 'standard',
        model: `${harness}-standard`,
        effort: 'medium',
        startedAt,
        durationMs: 1,
        machine: { name: 'test-machine', cores: 4, load: { start: [0, 0, 0], end: [0, 0, 0] } },
        exitCode: run.exitCode ?? 0,
        completed: true,
        turns,
        costUsd: run.costUsd ?? null,
        tokens: { input: 10, output: 5, cacheRead: 100, cacheWrite: 0 },
        registration: registrationOf(fixture),
        ...(run.maxTurns === undefined
          ? {}
          : { trigger: { maxTurns: run.maxTurns, stopped: true } }),
      }
      const opened = skills.map((skill) => ({ skill, file: 'SKILL.md', tool: 'sh' }))
      const name = `${startedAt.replaceAll(':', '-')}-${harness}-${condition}`
      await writeRun(join(runsDir, fixture.name, name), {
        record,
        activation: run.activation ?? opened,
        transcript: run.transcript ?? '',
        stderr: '',
        diff,
      })
    }),
  )
}
