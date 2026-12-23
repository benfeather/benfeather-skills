import { mkdir } from 'node:fs/promises'
import { join } from 'node:path'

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
}

/**
 * Writes run folders as `evals run` would, under the fixture's registration, without running
 * an agent. Each starts a second after the one before.
 *
 * @param runsDir - Where run folders go, one subfolder per fixture.
 * @param fixture - The fixture they ran.
 * @param runs - What each run did.
 */
export async function writeFakeRuns(
  runsDir: string,
  fixture: Fixture,
  runs: readonly FakeRun[],
): Promise<void> {
  await mkdir(join(runsDir, fixture.name), { recursive: true })
  await Promise.all(
    runs.map(async (run, index) => {
      const { condition, diff, harness = 'fake', skills = [], words = 0, turns = 3 } = run
      const startedAt = new Date(Date.UTC(2026, 11, 7, 0, 0, index)).toISOString()
      const record: RunRecord = {
        ...EMPTY_TRANSCRIPT,
        fixture: fixture.name,
        commit: fixture.commit,
        condition,
        revisions: {},
        instructions: '',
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
        exitCode: 0,
        completed: true,
        turns,
        tokens: { input: 10, output: 5, cacheRead: 100, cacheWrite: 0 },
        registration: registrationOf(fixture),
      }
      const activation = skills.map((skill) => ({ skill, file: 'SKILL.md', tool: 'sh' }))
      const name = `${startedAt.replaceAll(':', '-')}-${harness}-${condition}`
      await writeRun(join(runsDir, fixture.name, name), {
        record,
        activation,
        transcript: '',
        stderr: '',
        diff,
      })
    }),
  )
}
