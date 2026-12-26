import { countLine } from './format-counts.ts'
import { percent, score, verdictText } from './format-scorecard.ts'
import { alphaOf } from './keep-rule.ts'
import { pValue } from './p-value.ts'
import type { Both, Pool, PooledCohort, PooledFixture } from './pool.ts'
import type { PooledCount } from './pool-counts.ts'
import type { KeepVerdict } from './scorecard.ts'

/** What a row of the pool's table holds: a fixture's results, or the pool's. */
type Row = Pick<PooledFixture, 'runs' | 'score' | 'checkPassRates' | 'verdict'>

/**
 * Says what a verdict came to, in a word or two.
 *
 * @param verdict - The verdict.
 * @returns The words.
 */
function outcome(verdict: KeepVerdict): string {
  return verdict.keep === null ? 'no verdict' : verdict.keep ? 'keep' : 'cut'
}

/**
 * Formats a fixture's row, or the pool's.
 *
 * @param name - What its first cell says.
 * @param row - Its values.
 * @returns A Markdown table row.
 */
function rowText(name: string, row: Row): string {
  const { runs, score: won, checkPassRates, verdict } = row
  const cells = [
    name,
    runs.join(' / '),
    `${score(won)} / ${score(won === null ? null : 1 - won)}`,
    score(won === null ? null : 2 * won - 1),
    verdict.p === null ? score(null) : pValue(verdict.p),
    checkPassRates.map((rate) => percent(rate)).join(' / '),
    outcome(verdict),
  ]
  return `| ${cells.join(' | ')} |`
}

/**
 * Adds up the fixtures' runs.
 *
 * @param fixtures - The fixtures.
 * @returns The condition's runs and the baseline's.
 */
function runsOf(fixtures: readonly PooledFixture[]): Both<number> {
  return fixtures.reduce<Both<number>>(
    ([mine, base], { runs }) => [mine + runs[0], base + runs[1]],
    [0, 0],
  )
}

/**
 * Says which fixtures carry the verdict, one line each.
 *
 * @param cohort - The pooled cohort.
 * @returns Markdown list items; none when no fixture does.
 */
function carriedLines(cohort: PooledCohort): string[] {
  const { carriedBy, verdict } = cohort
  const rest = verdict.keep === true ? 'would not lead by the margin and checks' : 'would be kept'
  return carriedBy.map(
    (fixture) => `- **${fixture} carries the result**: without it, the rest ${rest}`,
  )
}

/**
 * Formats a cohort's pooled behaviour counts.
 *
 * @param counts - The counts.
 * @returns A Markdown section.
 */
function countSection(counts: readonly PooledCount[]): string {
  return [
    "### Behaviour counts\n\nRuns that did each, over the fixtures that count it. p: Fisher's exact test stratified by fixture, two-sided; who did better is judged within each fixture too. No score or verdict reads a count.\n",
    ...counts.map((count) => `${countLine(count)} (counted in ${count.fixtures.join(', ')})`),
  ].join('\n')
}

/**
 * Formats one pooled cohort.
 *
 * @param cohort - The cohort.
 * @param pool - The pool it is in.
 * @returns Markdown.
 */
function section(cohort: PooledCohort, pool: Pool): string {
  const { harness, model, effort, grader, fixtures, verdict, stopped, counts } = cohort
  const both = `${pool.condition} / ${pool.keep.baseline}`
  return [
    `## ${harness} ${model} (${effort}), graded by ${grader}`,
    '',
    `| Fixture | Runs (${both}) | Score (${both}) | Margin | p | Checks (${both}) | Verdict |`,
    '| --- | --- | --- | --- | --- | --- | --- |',
    ...fixtures.map((fixture) => rowText(fixture.fixture, fixture)),
    rowText('**Pooled**', { ...cohort, runs: runsOf(fixtures) }),
    '',
    verdictText(verdict),
    ...carriedLines(cohort),
    ...stopped.map(
      (fixture) =>
        `- The grader stopped on ${fixture}. Rerun the pool once it is back to ask for the skipped judgements`,
    ),
    ...(counts === undefined ? [] : [`\n${countSection(counts)}`]),
  ].join('\n')
}

/**
 * Formats a pool for a reader: per harness, model and effort, a row for each fixture and one for
 * the pool, the pooled verdict, which fixtures carry it, and the pooled behaviour counts, if any.
 *
 * @param pool - The pool.
 * @returns Markdown.
 */
export function formatPool(pool: Pool): string {
  const { fixtures, condition, keep, rechecked, cohorts } = pool
  const { baseline, margin } = keep
  const head = [
    `# ${condition} against ${baseline}, pooled over ${fixtures.join(', ')}`,
    '',
    `Score: share of pairwise wins, ties half; pooled, the mean of the fixtures' scores, each counting the same whatever its runs. Keep: checks no worse than ${baseline}, and at least ${margin} ahead in mean score, with p at most ${alphaOf(keep)}. p: the share of ways to relabel the runs, within each fixture alone, that put ${condition} as far ahead.`,
    ...(rechecked.length === 0
      ? []
      : [
          '',
          `Checks were amended or replayed after the runs in ${rechecked.join(', ')}: each one's own scorecard says what changed.`,
        ]),
  ].join('\n')
  return [head, ...cohorts.map((cohort) => section(cohort, pool))].join('\n\n') + '\n'
}
