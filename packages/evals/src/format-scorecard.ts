import type { Unreadable } from './judge.ts'
import type { KeepRule } from './keep-rule.ts'
import {
  type Cohort,
  type ConditionSummary,
  type KeepVerdict,
  MAX_SPREAD,
  RUNS_PAST_MAX_SPREAD,
  type Scorecard,
  type Skipped,
  type TieVerdict,
} from './scorecard.ts'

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
 * Formats the tie pair's verdict.
 *
 * @param verdict - The verdict.
 * @returns A Markdown list item.
 */
function tieLine(verdict: TieVerdict): string {
  const head = `- ${verdict.pair.join(' against ')}:`
  return verdict.winner === null
    ? `${head} **no winner**: ${verdict.withheld}`
    : `${head} **${verdict.winner}** wins on ${verdict.by} (margin ${score(verdict.margin)})`
}

/**
 * Asks for more runs of a condition whose spread is too wide.
 *
 * @param summary - The condition's summary.
 * @returns A Markdown list item.
 */
function moreRunsLine(summary: ConditionSummary): string {
  const { condition, spread, runs } = summary
  return `- ${condition}: **needs ${RUNS_PAST_MAX_SPREAD} runs**, has ${runs}: its spread, ${score(spread)}, passes ${MAX_SPREAD}`
}

/**
 * States the keep rule the verdicts apply.
 *
 * @param rule - The fixture's keep rule.
 * @returns One paragraph.
 */
function ruleText(rule: KeepRule): string {
  const { baseline, margin, tie } = rule
  const keep = `Keep: checks no worse than ${baseline}, median score ${margin} above it.`
  return tie === undefined
    ? keep
    : `${keep} ${tie.join(' against ')}: the better check rate wins, then a median score ${margin} above the other's, then fewer words.`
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
    ...(cohort.tie === null ? [] : [tieLine(cohort.tie)]),
    ...cohort.conditions
      .filter(({ needsMoreRuns }) => needsMoreRuns)
      .map((each) => moreRunsLine(each)),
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
 * spread, check pass rate, median turns and tokens, activation rate), each keep verdict, the tie
 * pair's, and each condition that needs more runs.
 *
 * @param scorecard - The scorecard.
 * @returns Markdown.
 */
export function formatScorecard(scorecard: Scorecard): string {
  const { fixture, keep } = scorecard
  const head = `# ${fixture}\n\nScore: share of pairwise wins, ties half. ${ruleText(keep)}`
  return [head, ...scorecard.cohorts.map(section)].join('\n\n') + '\n'
}
