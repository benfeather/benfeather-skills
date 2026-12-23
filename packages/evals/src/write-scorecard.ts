import { writeFile } from 'node:fs/promises'
import { join } from 'node:path'

import { formatScorecard } from './format-scorecard.ts'
import type { Pair } from './grade-pair.ts'
import type { Scorecard } from './scorecard.ts'

/**
 * Writes a scorecard beside its run folders, as JSON and as Markdown for a reader:
 * `scorecard.json` and `scorecard.md`, or `scorecard-<one>-vs-<other>` for a pair graded alone,
 * so grading one pair replaces no other scorecard.
 *
 * @param dir - The fixture's folder of runs.
 * @param scorecard - The scorecard.
 * @param pair - The two conditions it grades, or undefined for all of them.
 * @returns The Markdown.
 */
export async function writeScorecard(
  dir: string,
  scorecard: Scorecard,
  pair: Pair | undefined,
): Promise<string> {
  const name = pair === undefined ? 'scorecard' : `scorecard-${pair.join('-vs-')}`
  const report = formatScorecard(scorecard)
  await Promise.all([
    writeFile(join(dir, `${name}.json`), `${JSON.stringify(scorecard, undefined, 2)}\n`),
    writeFile(join(dir, `${name}.md`), report),
  ])
  return report
}
