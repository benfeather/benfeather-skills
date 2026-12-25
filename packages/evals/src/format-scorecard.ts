import type { Unreadable } from './grader-answer.ts'
import { alphaOf, type KeepRule } from './keep-rule.ts'
import type { Cohort, Scorecard } from './cohort.ts'
import { costAgainst, dollars } from './format-cost.ts'
import { countSection } from './format-counts.ts'
import { recheckLines } from './format-rechecks.ts'
import { reachText } from './format-reach.ts'
import { pValue } from './p-value.ts'
import {
  type ConditionSummary,
  type KeepVerdict,
  type Skipped,
  type TieVerdict,
  type Why,
} from './scorecard.ts'

/** What a table shows for a value that does not apply. */
const NONE = '–'

/**
 * Formats a share as a whole percentage.
 *
 * @param value - A share from 0 to 1, or null.
 * @returns The percentage, or a dash.
 */
export function percent(value: number | null): string {
  return value === null ? NONE : `${Math.round(value * 100)}%`
}

/**
 * Formats a score to two places.
 *
 * @param value - A score, or null.
 * @returns The score, or a dash.
 */
export function score(value: number | null): string {
  return value === null ? NONE : value.toFixed(2)
}

/**
 * Formats a condition's activation rate, with how many runs it leaves out as unknown, if any.
 *
 * @param summary - The condition's summary.
 * @returns The text, such as `50% (1 unknown)`.
 */
function activation(summary: ConditionSummary): string {
  const { activationRate, unknownActivations: unknown } = summary
  const rate = percent(activationRate)
  return unknown === 0 ? rate : `${rate} (${unknown} unknown)`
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
    score(summary.meanScore),
    score(summary.spread),
    percent(summary.checkPassRate),
    String(summary.medianTurns),
    `${tokens.input} / ${tokens.output}`,
    summary.medianCostUsd === null ? NONE : dollars(summary.medianCostUsd),
    summary.medianProductWords === null ? NONE : String(summary.medianProductWords),
    activation(summary),
  ]
  return `| ${cells.join(' | ')} |`
}

/**
 * Formats one keep verdict.
 *
 * @param verdict - The verdict.
 * @returns A Markdown list item.
 */
export function verdictText(verdict: KeepVerdict): string {
  const { condition, baseline } = verdict
  if (verdict.keep === null) return `- ${condition}: **no verdict**: ${verdict.withheld}`
  return `- ${condition}: **${verdict.keep ? 'keep' : 'cut'}** (margin ${score(verdict.margin)} over ${baseline}, ${pValue(verdict.p)})`
}

/**
 * Formats one keep verdict with what the two conditions' runs cost.
 *
 * @param verdict - The verdict.
 * @param conditions - The cohort's summaries.
 * @returns A Markdown list item.
 */
function verdictLine(verdict: KeepVerdict, conditions: readonly ConditionSummary[]): string {
  const { condition, baseline, keep } = verdict
  const cost = keep === null ? '' : costAgainst(conditions, [condition, baseline])
  return `${verdictText(verdict)}${cost}`
}

/**
 * Formats how a condition's skills were reached.
 *
 * @param summary - The condition's summary.
 * @returns A Markdown list item, or none for a condition without skills.
 */
function reachLines(summary: ConditionSummary): string[] {
  const { condition, reach } = summary
  return reach === null ? [] : [`- Skills of ${condition}: ${reachText(reach)}`]
}

/**
 * Formats the tie pair's verdict.
 *
 * @param verdict - The verdict.
 * @param conditions - The cohort's summaries, for what the two conditions' runs cost.
 * @returns A Markdown list item.
 */
function tieLine(verdict: TieVerdict, conditions: readonly ConditionSummary[]): string {
  const head = `- ${verdict.pair.join(' against ')}:`
  return verdict.winner === null
    ? `${head} **no winner**: ${verdict.withheld}`
    : `${head} **${verdict.winner}** wins on ${verdict.by} (margin ${score(verdict.margin)}, ${pValue(verdict.p)})${costAgainst(conditions, verdict.pair)}`
}

/**
 * States the keep rule the verdicts apply.
 *
 * @param rule - The fixture's keep rule.
 * @returns One paragraph.
 */
function ruleText(rule: KeepRule): string {
  const { baseline, margin, tie } = rule
  const ahead = `at least ${margin} ahead in mean score between the two, with p at most ${alphaOf(rule)}`
  const keep = `Keep: checks no worse than ${baseline}, and ${ahead}. p: the share of ways to relabel the two conditions' runs that put one as far ahead.`
  return tie === undefined
    ? keep
    : `${keep} ${tie.join(' against ')}: the better check rate wins, then the one ahead by the same rule, then fewer words.`
}

/**
 * Formats why one condition was preferred: each thing it did, with how many judgements gave it.
 *
 * @param why - The why.
 * @returns Markdown.
 */
function whySection(why: Why): string {
  const { preferred, over, judgements } = why
  const head = `### Why ${preferred} was preferred over ${over}`
  const counts = `${judgements.preferring} of ${judgements.readable} judgements preferred it`
  return 'withheld' in why
    ? `${head}\n\n${counts}. No summary: ${why.withheld}`
    : [
        `${head}\n\n${counts}. In brackets, how many of them gave each reason:\n`,
        ...why.lines.map((line) => `- ${line.did} (${line.judgements})`),
      ].join('\n')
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
    '| Condition | Runs | Words | Score | Spread | Checks | Turns | Tokens in / out | Cost | Product words | Activation |',
    '| --- | --- | --- | --- | --- | --- | --- | --- | --- | --- | --- |',
    ...cohort.conditions.map(row),
    '',
    ...cohort.conditions.flatMap(reachLines),
    ...cohort.verdicts.map((verdict) => verdictLine(verdict, cohort.conditions)),
    ...(cohort.tie === null ? [] : [tieLine(cohort.tie, cohort.conditions)]),
    `- ${cohort.judgements.length} pairwise judgements, each pair in ${cohort.orders === 'one' ? 'one order' : 'both orders'}: ${count('failed')} failed (the grader gave no verdict), ${count('malformed')} malformed, ${count('skipped')} skipped`,
    ...(cohort.stopped === null
      ? []
      : [
          `- ${cohort.grader} stopped: ${cohort.stopped}. Rerun the scorecard once it is back to ask for the skipped judgements`,
        ]),
    ...(cohort.counts === undefined ? [] : [`\n${countSection(cohort.counts)}`]),
    ...cohort.why.map((why) => `\n${whySection(why)}`),
  ].join('\n')
}

/**
 * Formats a scorecard for a reader: which runs' checks were amended or replayed, then per cohort, a table of conditions (word count, mean score
 * with its spread, check pass rate, median turns, tokens and cost, the words of a prose product, activation rate), how each
 * condition's skills were reached, each keep verdict and the tie pair's, with the margin and p-value it rests on, then its behaviour counts, if
 * any, and why each pair's preferred side was preferred.
 *
 * @param scorecard - The scorecard.
 * @returns Markdown.
 */
export function formatScorecard(scorecard: Scorecard): string {
  const { fixture, keep, registration } = scorecard
  const rechecks = recheckLines(scorecard.rechecks, registration).join('\n')
  const head = `# ${fixture}\n\nScore: share of pairwise wins, ties half. ${ruleText(keep)}`
  const parts = [head, rechecks, ...scorecard.cohorts.map(section)]
  return parts.filter((part) => part !== '').join('\n\n') + '\n'
}
