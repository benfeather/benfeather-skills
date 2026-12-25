import { readdir, rename, writeFile } from 'node:fs/promises'
import { join } from 'node:path'

import type { Scorecard } from './cohort.ts'
import { formatPool } from './format-pool.ts'
import { formatScorecard } from './format-scorecard.ts'
import type { Pool } from './pool.ts'

/** A report's two files: its data, and the same as Markdown for a reader. */
interface ReportFiles {
  /** Their name, less the extension. */
  readonly name: string
  readonly data: Scorecard | Pool
  readonly report: string
}

/**
 * Writes a report as JSON and as Markdown.
 *
 * @param dir - The folder.
 * @param files - Its files.
 */
async function writeReport(dir: string, files: ReportFiles): Promise<void> {
  const { name, data, report } = files
  await Promise.all([
    writeFile(join(dir, `${name}.json`), `${JSON.stringify(data, undefined, 2)}\n`),
    writeFile(join(dir, `${name}.md`), report),
  ])
}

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
  await writeReport(dir, { name, data: scorecard, report })
  return report
}

/**
 * Writes a pool beside its fixtures' folders of runs, as `pool-<condition>-vs-<baseline>.json`
 * and `.md`, over the pair's pool before.
 *
 * @param runsDir - Where run folders go, one subfolder per fixture.
 * @param pool - The pool.
 * @returns The Markdown.
 */
export async function writePool(runsDir: string, pool: Pool): Promise<string> {
  const report = formatPool(pool)
  const name = `pool-${pool.condition}-vs-${pool.keep.baseline}`
  await writeReport(runsDir, { name, data: pool, report })
  return report
}

/** The reports in a folder of runs whose names begin so: scorecards in a fixture's, pools in the one above. */
export type ReportKind = 'scorecard' | 'pool'

/**
 * Renames a folder's scorecards or pools, when check results they rest on are about to be
 * replaced, so none is taken for the current one.
 *
 * @param dir - The folder.
 * @param kind - Which to rename.
 * @param at - When, ISO 8601.
 * @returns Their new names.
 */
export async function setReportsAside(
  dir: string,
  kind: ReportKind,
  at: string,
): Promise<string[]> {
  const names = (await readdir(dir)).filter(
    (name) => name.startsWith(kind) && /\.(?:json|md)$/u.test(name),
  )
  return Promise.all(
    names.map(async (name) => {
      const aside = `superseded-${at.replaceAll(':', '-')}-${name}`
      await rename(join(dir, name), join(dir, aside))
      return aside
    }),
  )
}
