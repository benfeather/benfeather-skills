import { occurrences } from './format-counts.ts'
import type { Pilot, Piloted } from './pilot.ts'
import type { SizedPilot } from './pilot-files.ts'
import { sampleSize } from './pilot-sizes.ts'
import type { Spend } from './spend.ts'

/**
 * Formats what runs and judgements cost.
 *
 * @param spend - The spend.
 * @returns It in words.
 */
function spendText(spend: Spend): string {
  const { runs, judgements, usd } = spend
  const price = usd === null ? 'an unknown cost' : `$${usd.toFixed(2)}`
  return `${price} (${runs} runs, ${judgements} judgements)`
}

/**
 * Lists how often each check passed and each counted behaviour happened, and flags a task on which
 * neither can show a difference. Where no grader judged the runs, they alone admit it otherwise.
 *
 * @param pilot - The pilot.
 * @returns The lines.
 */
function checkLines(pilot: Pilot): string[] {
  const { checks, counts, flagged, grader } = pilot
  const admission = flagged
    ? '**Flagged:** every run passes every check and no behaviour count varies, so by these runs neither can show a difference on this task.'
    : grader === null
      ? '**Admitted:** a check fails on some run or a behaviour count varies, so either can show a difference on this task.'
      : null
  return [
    '| check | passed |',
    '| --- | --- |',
    ...checks.map(({ name, passed, runs }) => `| ${name} | ${passed} of ${runs} |`),
    ...(counts.length === 0 ? [] : ['', '| behaviour | runs that did it |', '| --- | --- |']),
    ...counts.map((count) => `| ${count.name} | ${occurrences(count)} |`),
    ...(admission === null ? [] : ['', admission]),
  ]
}

/**
 * Says how the variance splits, what cohorts of each size can tell, and which size this pilot
 * recommends; or why it recommends none.
 *
 * @param pilot - The pilot.
 * @returns The lines.
 */
function sizeLines(pilot: Pilot): string[] {
  const { variance, sizes, margin, recommended, allTied } = pilot
  if (variance === null) {
    return ['**No size recommended:** fewer than 3 runs had a verdict on every pair between them.']
  }
  if (allTied) {
    return ['**No size recommended:** nothing was measured, since the grader tied every pair.']
  }
  return [
    `Variance: ${variance.runs.toFixed(4)} between runs, ${variance.rest.toFixed(4)} left in a judgement (the pair and the grader).`,
    '',
    '| runs per condition | standard error of the score | smallest margin found |',
    '| --- | --- | --- |',
    ...sizes.map(
      (size) => `| ${size.runs} | ${size.standardError.toFixed(3)} | ${size.margin.toFixed(2)} |`,
    ),
    '',
    `**Recommended:** ${recommended} runs per condition, to find a margin of ${margin} four times in five (two-sided 5%), if the other condition's runs vary as these do.`,
  ]
}

/**
 * Formats the size one pilot gave.
 *
 * @param pilot - The pilot.
 * @returns It in words.
 */
function sizeText(pilot: SizedPilot): string {
  const { condition, recommended, allTied } = pilot
  return `${condition}: ${recommended ?? (allTied ? 'nothing measured' : 'no size')}`
}

/**
 * Says which size a cohort needs by every condition piloted, or which condition to pilot next.
 *
 * @param piloted - The pilot, and those beside it.
 * @returns The line.
 */
function sampleLine(piloted: Piloted): string {
  const { pilot, pilots } = piloted
  const { condition, baseline, recommended } = pilot
  const sample = sampleSize(pilots)
  if (sample !== null && pilots.length > 1) {
    const each = pilots.map((one) => sizeText(one)).join('; ')
    return `**Sample size:** ${sample.runs} runs per condition, set by ${sample.condition}, the larger of the conditions piloted (${each}).`
  }
  const other = condition === baseline ? 'the candidate condition' : baseline
  return recommended === null
    ? `Pilot ${other} for a size.`
    : `The sample size is the larger of the two conditions': pilot ${other} too.`
}

/**
 * Formats what judging the runs gave: what stopped it, which runs it left out and the sizes.
 *
 * @param piloted - The pilot, and those beside it.
 * @returns The lines, ending in an empty one; none when the runs weren't judged.
 */
function judgingLines(piloted: Piloted): string[] {
  const { pilot } = piloted
  const { grader, leftOut, stopped } = pilot
  if (grader === null) return []
  return [
    ...(stopped === null ? [] : [`**Grader stopped:** ${stopped}`, '']),
    ...(leftOut.length === 0
      ? []
      : [`Left out, for a judgement that gave no verdict: ${leftOut.join(', ')}.`, '']),
    ...sizeLines(pilot),
    '',
    sampleLine(piloted),
    '',
  ]
}

/**
 * Formats a pilot for a reader.
 *
 * @param piloted - The pilot, and how many runs it made.
 * @returns Its report, as Markdown.
 */
export function formatPilot(piloted: Piloted): string {
  const { pilot, made, file } = piloted
  const { fixture, condition, harness, model, effort, runs, grader } = pilot
  const judged = grader === null ? 'none judged' : `each pair judged once by ${grader}`
  return [
    `# ${fixture}: pilot of ${condition}`,
    '',
    `${runs.length} runs of ${harness} ${model} at ${effort} effort, ${made} made now; ${judged}.`,
    '',
    ...checkLines(pilot),
    '',
    ...judgingLines(piloted),
    `Cost: ${spendText(pilot.cost)}.`,
    ...(pilot.forecast === null
      ? []
      : [
          `Forecast for a cohort of ${pilot.recommended} runs per condition: ${spendText(pilot.forecast)}.`,
        ]),
    `Written to ${file}`,
  ].join('\n')
}
