import { readFile } from 'node:fs/promises'
import { join } from 'node:path'

import type { Check, Fixture } from '../src/load-fixture.ts'
import { loadGreet } from './harness-fixtures.ts'

/**
 * A check that passes and counts its own starts.
 *
 * @param log - The file it adds a line to each time it starts.
 * @returns The check.
 */
function countingCheck(log: string): Check {
  return { name: 'counts its starts', run: `echo started >> '${log}'` }
}

/**
 * Counts how often a {@link countingCheck} started.
 *
 * @param log - Its file.
 * @returns The number of starts.
 */
export async function startsOf(log: string): Promise<number> {
  const text = await readFile(log, 'utf8').catch(() => '')
  return text.split('\n').length - 1
}

/**
 * The greet fixture with checks of its own and a folder for its runs.
 *
 * @param work - The test's work folder.
 * @param name - The folder, under it.
 * @returns The fixture, whose first check counts its starts in `log`, and `runsDir`.
 */
export async function countedGreet(
  work: string,
  name: string,
): Promise<{ fixture: Fixture; log: string; runsDir: string }> {
  const { fixture } = await loadGreet()
  const log = join(work, `${name}.log`)
  const checks = [countingCheck(log), ...fixture.checks]
  return { fixture: { ...fixture, checks }, log, runsDir: join(work, name) }
}
