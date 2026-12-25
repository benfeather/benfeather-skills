import type { Pilot, Piloted } from './pilot.ts'
import type { CheckFlag } from './pilot-checks.ts'
import type { Spend } from './spend.ts'

/** What each flag tells the reader. */
const FLAG_TEXT: Readonly<Record<CheckFlag, string>> = {
  'all-pass':
    'every run passes every check, so the checks cannot put another condition ahead: only the grader can show a difference.',
  'none-pass':
    'no run passes any check, so the checks show a difference only if another condition does what none of these runs could.',
}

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
 * Lists how often each check passed, and flags checks that can't show a difference.
 *
 * @param pilot - The pilot.
 * @returns The lines.
 */
function checkLines(pilot: Pilot): string[] {
  const { checks, flag } = pilot
  return [
    '| check | passed |',
    '| --- | --- |',
    ...checks.map(({ name, passed, runs }) => `| ${name} | ${passed} of ${runs} |`),
    ...(flag === null ? [] : ['', `**Flagged:** ${FLAG_TEXT[flag]}`]),
  ]
}

/**
 * Says how the variance splits, what cohorts of each size can tell, and which size to use; or why
 * there is no size.
 *
 * @param pilot - The pilot.
 * @returns The lines.
 */
function sizeLines(pilot: Pilot): string[] {
  const { condition, variance, sizes, margin, recommended, allTied } = pilot
  if (variance === null) {
    return ['**No size recommended:** fewer than 3 runs had a verdict on every pair between them.']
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
    `**Recommended:** ${recommended} runs per condition, to find a margin of ${margin} four times in five (two-sided 5%).`,
    '',
    allTied
      ? `**Nothing measured:** the grader tied every pair, so that is only the fewest runs the keep rule can settle, not a size these runs support. Pilot the condition to be compared with ${condition}, and use its size.`
      : `This takes the other condition's runs to vary as ${condition}'s do. When they vary more, it is too few: pilot that condition too, and use the larger size.`,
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
  const { fixture, condition, harness, model, effort, runs, grader, leftOut, stopped } = pilot
  return [
    `# ${fixture}: pilot of ${condition}`,
    '',
    `${runs.length} runs of ${harness} ${model} at ${effort} effort, ${made} made now; each pair judged once by ${grader}.`,
    '',
    ...checkLines(pilot),
    '',
    ...(stopped === null ? [] : [`**Grader stopped:** ${stopped}`, '']),
    ...(leftOut.length === 0
      ? []
      : [`Left out, for a judgement that gave no verdict: ${leftOut.join(', ')}.`, '']),
    ...sizeLines(pilot),
    '',
    `Cost: ${spendText(pilot.cost)}.`,
    ...(pilot.forecast === null
      ? []
      : [`Forecast for a cohort of that size, two conditions: ${spendText(pilot.forecast)}.`]),
    `Written to ${file}`,
  ].join('\n')
}
