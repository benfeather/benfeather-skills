import type { Unreadable } from './judge.ts'
import type { Cohort, ConditionSummary, KeepVerdict, Scorecard, Skipped } from './scorecard.ts'

/** What a table shows for a value that does not apply. */
const NONE = '–'

/**
 * Formats a share as a whole percentage.
 *
 * @param value - A share from 0 to 1, or null.
 * @returns The percentage, or a dash.
 */
function percent(value: number | null): string {
  return value === null ? NONE : `${Math.round(value * 100)}%`
}

/**
 * Formats a score to two places.
 *
 * @param value - A score, or null.
 * @returns The score, or a dash.
 */
function score(value: number | null): string {
  return value === null ? NONE : value.toFixed(2)
}

/**
 * Formats one condition's row.
 *
 * @param summary - The condition's summary.
 * @returns A Markdown table row.
 */
function row(summary: ConditionSummary): string {
  const { medianTokens: tokens } = summary
  const cells = [
    summary.condition,
    String(summary.runs),
    summary.words === null ? NONE : String(summary.words),
    score(summary.medianScore),
    score(summary.spread),
    percent(summary.checkPassRate),
    String(summary.medianTurns),
    `${tokens.input} / ${tokens.output}`,
    percent(summary.activationRate),
  ]
  return `| ${cells.join(' | ')} |`
}

/**
 * Formats one keep verdict.
 *
 * @param verdict - The verdict.
 * @returns A Markdown list item.
 */
function verdictLine(verdict: KeepVerdict): string {
  if (verdict.keep === null) {
    return `- ${verdict.condition}: **no verdict**: ${verdict.withheld}`
  }
  return `- ${verdict.condition}: **${verdict.keep ? 'keep' : 'cut'}** (margin ${score(verdict.margin)} over ${verdict.baseline})`
}

/**
 * Formats one cohort's section.
 *
 * @param cohort - The cohort.
 * @returns Markdown.
 */
function section(cohort: Cohort): string {
  const count = (unreadable: Unreadable | Skipped['unreadable']): number =>
    cohort.judgements.filter((each) => each.better === null && each.unreadable === unreadable)
      .length
  return [
    `## ${cohort.harness} ${cohort.model} (${cohort.effort}), graded by ${cohort.grader}`,
    '',
    '| Condition | Runs | Words | Score | Spread | Checks | Turns | Tokens in / out | Activation |',
    '| --- | --- | --- | --- | --- | --- | --- | --- | --- |',
    ...cohort.conditions.map(row),
    '',
    ...cohort.verdicts.map(verdictLine),
    `- ${cohort.judgements.length} pairwise judgements: ${count('failed')} failed (the grader gave no verdict), ${count('malformed')} malformed, ${count('skipped')} skipped`,
    ...(cohort.stopped === null
      ? []
      : [
          `- ${cohort.grader} stopped: ${cohort.stopped}. Rerun the scorecard once it is back to ask for the skipped judgements`,
        ]),
  ].join('\n')
}

/**
 * Formats a scorecard for a reader: per cohort, a table of conditions (word count, median score with its
 * spread, check pass rate, median turns and tokens, activation rate) and each keep verdict.
 *
 * @param scorecard - The scorecard.
 * @returns Markdown.
 */
export function formatScorecard(scorecard: Scorecard): string {
  const { fixture, keep } = scorecard
  const head = `# ${fixture}\n\nScore: share of pairwise wins, ties half. Keep: checks no worse than ${keep.baseline}, median score ${keep.margin} above it.`
  return [head, ...scorecard.cohorts.map(section)].join('\n\n') + '\n'
}
