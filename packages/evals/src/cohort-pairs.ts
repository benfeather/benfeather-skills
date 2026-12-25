import { readFile } from 'node:fs/promises'
import { join } from 'node:path'

import { graderInput, type ShownRun } from './grader-input.ts'
import type { Pair } from './judge-pairs.ts'
import type { Fixture } from './load-fixture.ts'
import { crossPairs, type Orders } from './pair-order.ts'
import type { StoredRun } from './read-runs.ts'
import { readAccount } from './run-account.ts'
import { RUN_FILES } from './run-record.ts'

/**
 * Reads what the grader is shown of a run beyond its diff, when the fixture asks for it.
 *
 * @param run - The run.
 * @param fixture - The fixture.
 * @returns The run, with its account if the grader is to see it.
 */
async function shownRun(run: StoredRun, fixture: Fixture): Promise<StoredRun & ShownRun> {
  if (!fixture.graderSeesRun) return run
  const transcript = await readFile(join(run.dir, RUN_FILES.transcript), 'utf8')
  return { ...run, account: readAccount(transcript) }
}

/** How a cohort's pairs are shown to its grader. */
export interface PairShowing {
  /** Says whether the grader sees more than the diffs. */
  readonly fixture: Fixture
  /** Everything that names a run (its folder, harness, model and skills), for the input to leave out. */
  readonly labels: readonly string[]
  /** How many orders each pair is shown in. */
  readonly orders: Orders
}

/** Chooses which runs are judged against which, and which of each two is change A. */
export type Pairing = <T extends StoredRun>(runs: readonly T[]) => readonly (readonly [T, T])[]

/**
 * Lists pairs of runs with the grader's whole input for each.
 *
 * @param runs - The runs.
 * @param showing - The fixture and the labels to leave out.
 * @param pairing - Chooses the pairs.
 * @returns The pairs.
 */
export async function pairInputs(
  runs: readonly StoredRun[],
  showing: Omit<PairShowing, 'orders'>,
  pairing: Pairing,
): Promise<Pair[]> {
  const { fixture, labels } = showing
  const shown = await Promise.all(runs.map((run) => shownRun(run, fixture)))
  return pairing(shown).map(([a, b]) => ({
    a: a.id,
    b: b.id,
    input: graderInput(fixture, [a, b], labels),
  }))
}

/**
 * Lists every cross-condition pair of a cohort's runs, in the orders asked for, with the
 * grader's whole input for it.
 *
 * @param runs - The cohort's runs.
 * @param showing - The fixture, the labels to leave out and the orders.
 * @returns The pairs.
 */
export function crossPairInputs(runs: readonly StoredRun[], showing: PairShowing): Promise<Pair[]> {
  return pairInputs(runs, showing, (shown) => crossPairs(shown, showing.orders))
}
