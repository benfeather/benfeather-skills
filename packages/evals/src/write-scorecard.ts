import { readdir, rename, writeFile } from 'node:fs/promises'
import { join } from 'node:path'

import { formatScorecard } from './format-scorecard.ts'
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
  pair: readonly string[] | undefined,
): Promise<string> {
  const name = pair === undefined ? 'scorecard' : `scorecard-${pair.join('-vs-')}`
  const report = formatScorecard(scorecard)
  await Promise.all([
    writeFile(join(dir, `${name}.json`), `${JSON.stringify(scorecard, undefined, 2)}\n`),
    writeFile(join(dir, `${name}.md`), report),
  ])
  return report
}

/**
 * Renames a fixture's scorecards, whose check results are about to be replaced, so none is taken
 * for the current one.
 *
 * @param dir - The fixture's folder of runs.
 * @param at - When, ISO 8601.
 * @returns Their new names.
 */
export async function setScorecardsAside(dir: string, at: string): Promise<string[]> {
  const names = (await readdir(dir)).filter((name) => /^scorecard.*\.(?:json|md)$/u.test(name))
  return Promise.all(
    names.map(async (name) => {
      const aside = `superseded-${at.replaceAll(':', '-')}-${name}`
      await rename(join(dir, name), join(dir, aside))
      return aside
    }),
  )
}
