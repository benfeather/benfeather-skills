import { readdir } from 'node:fs/promises'
import { join } from 'node:path'

import { recordFirstChecks } from '../src/check-record.ts'
import type { Fixture } from '../src/load-fixture.ts'
import { type Pilot, pilot, type Piloted } from '../src/pilot.ts'
import { registrationOf } from '../src/registration.ts'
import { EMPTY_TRANSCRIPT } from '../src/transcript.ts'
import {
  fakeGrader,
  fakeGradingContext,
  type GraderAct,
  inProcessExec,
  prefer,
  PREFERRED,
} from './fake-grader.ts'
import type { FakeRun } from './fake-runs.ts'
import { GREET_FIX, loadGreet } from './harness-fixtures.ts'

/** What a fake agent run costs, in dollars. */
export const RUN_USD = 0.5

/** What a fake judgement costs, in dollars. */
export const JUDGEMENT_USD = 0.02

/** A run without skills. */
export const PLAIN: FakeRun = { condition: 'none', diff: GREET_FIX, costUsd: RUN_USD }

/** One that the grader prefers to it. */
export const LIKED: FakeRun = { ...PLAIN, diff: `${GREET_FIX}${PREFERRED}\n` }

/** Three of each. */
export const SIX = [PLAIN, LIKED, PLAIN, LIKED, PLAIN, LIKED]

/**
 * A grader that charges for each judgement.
 *
 * @param decide - Turns its input into what it does.
 * @returns The grader's harness.
 */
function paidGrader(decide: (prompt: string) => GraderAct): ReturnType<typeof fakeGrader> {
  return {
    ...fakeGrader(decide),
    parseTranscript: () => ({ ...EMPTY_TRANSCRIPT, completed: true, costUsd: JUDGEMENT_USD }),
  }
}

/** What a test's pilot is given: its runs folder, and what differs from asking for six runs of `none`. */
export interface Piloting {
  readonly fixture: Fixture
  readonly runsDir: string
  readonly decide?: (prompt: string) => GraderAct
  readonly changes?: Partial<Parameters<typeof pilot>[0]>
}

/**
 * Pilots a fixture in process, refusing to make a run unless the test says how.
 *
 * @param given - The fixture, the runs folder, the grader's decisions and the request's changes.
 * @returns The pilot, how many runs it made and the pilots beside it.
 */
export async function piloting(given: Piloting): Promise<Pilot & Pick<Piloted, 'made' | 'pilots'>> {
  const { fixture, runsDir, decide = prefer, changes } = given
  const grader = paidGrader(decide)
  const {
    pilot: found,
    made,
    pilots,
  } = await pilot(
    {
      fixture,
      runsDir,
      condition: 'none',
      count: 6,
      margin: 0.3,
      judged: true,
      makeRuns: () => Promise.reject(new Error('made a run')),
      ...changes,
    },
    fakeGradingContext(() => grader, undefined, inProcessExec),
  )
  return { ...found, made, pilots }
}

/** What to record on runs, a value for each in the order they started. */
export interface RecordedResults extends Pick<Piloting, 'fixture' | 'runsDir'> {
  /** Whether each passed the fixture's one check. */
  readonly passes: readonly boolean[]
  /** Whether each did what the fixture's one count looks for, null when its log can't tell. */
  readonly did?: readonly (boolean | null)[]
}

/**
 * Records what a check and a count found on each recorded run.
 *
 * @param found - The runs and the results.
 */
export async function recordResults(found: RecordedResults): Promise<void> {
  const { fixture, runsDir, passes, did = [] } = found
  const dir = join(runsDir, fixture.name)
  const ids = (await readdir(dir)).toSorted()
  const [{ name } = { name: '' }] = fixture.checks
  await Promise.all(
    passes.map((passed, place) =>
      recordFirstChecks(join(dir, ids[place] ?? ''), {
        at: '2026-12-07T00:00:00.000Z',
        registration: registrationOf(fixture),
        amendment: null,
        results: [{ name, passed, exitCode: passed ? 0 : 1 }],
        counts: fixture.counts.map((count) => ({
          name: count.name,
          happened: did[place] ?? null,
        })),
      }),
    ),
  )
}

/**
 * The greet fixture with the first of its checks alone.
 *
 * @returns The fixture.
 */
export async function oneCheckGreet(): Promise<Fixture> {
  const { fixture } = await loadGreet()
  return { ...fixture, checks: fixture.checks.slice(0, 1) }
}
