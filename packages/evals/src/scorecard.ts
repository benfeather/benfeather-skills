import type { Better, Verdict } from './judge.ts'
import { alphaOf, type KeepRule, reaches } from './keep-rule.ts'
import { lowestP, permutationP } from './permutation-test.ts'
import type { StoredRun } from './read-runs.ts'
import type { CheckResult } from './run-checks.ts'
import { type SkillReach, skillReach } from './skill-reach.ts'
import type { WhySummary } from './why-log.ts'

/** A judgement not asked for, because its grader had stopped; a rerun asks for it. */
export interface Skipped {
  readonly better: null
  readonly unreadable: 'skipped'
  readonly reason: string
}

/** One pairwise verdict: run `a` shown as change A, run `b` as change B. */
export type Judgement = {
  readonly a: string
  readonly b: string
  /** The grader's whole input, kept so anyone can check what it saw. */
  readonly input: string
} & (Verdict | Skipped)

/** One run's check results, in the fixture's order. */
export interface RunChecks {
  /** The run folder's name. */
  readonly run: string
  readonly results: readonly CheckResult[]
}

/** A condition's results in one cohort. */
export interface ConditionSummary {
  readonly condition: string
  readonly runs: number
  /**
   * The words of its skill text, or null when its runs don't share one count: one was recorded
   * without it, or the text changed between them.
   */
  readonly words: number | null
  /** Each scored run's grader score: its share of pairwise wins, ties counting half. */
  readonly scores: readonly number[]
  /** The mean score, or null when no run has a readable verdict. */
  readonly meanScore: number | null
  /** The highest score less the lowest, or null when none. */
  readonly spread: number | null
  /**
   * Its mean score against each other condition alone, by that condition's name: the share of
   * their judgements it won. A condition with no readable verdict against it is left out.
   */
  readonly winShares: Readonly<Record<string, number>>
  /** The share of check runs that passed, or null when the fixture has no checks. */
  readonly checkPassRate: number | null
  /** Each run's check results, so a failed run traces to the checks that failed it. */
  readonly checks: readonly RunChecks[]
  readonly medianTurns: number
  /** Median input tokens, cached or not, and median output tokens. */
  readonly medianTokens: { readonly input: number; readonly output: number }
  /**
   * The share of runs that opened one of the condition's skills, among those whose log tells, or
   * null when none does or the condition has no skills.
   */
  readonly activationRate: number | null
  /** How many runs {@link activationRate} leaves out, since their log can't tell. */
  readonly unknownActivations: number
  /**
   * Whether its runs were told to open its skills or found them, and how many opened each; null
   * when it has no skills, or a run was recorded before its instructions were.
   */
  readonly reach: SkillReach | null
  /** The judgements of this condition's runs: how many were asked, and how many gave a verdict. */
  readonly judgements: { readonly readable: number; readonly total: number }
}

/**
 * The share of a condition's judgements, and of its baseline's, that must give a verdict before
 * the keep rule is applied. The pilot's healthy scorecards lost 1 judgement in 108; the one a
 * usage limit hit kept 5 and 11 of 54. A condition of 3 runs in a cohort of 3 conditions has 36
 * judgements, so this allows 3 unreadable, several times the healthy rate, and refuses scraps.
 */
export const MIN_READABLE_SHARE = 0.9

/**
 * Whether a condition's skills are kept, by the fixture's keep rule; or no verdict, when too
 * few of its or its baseline's judgements could be read, or too few runs were made to tell.
 */
export type KeepVerdict = {
  readonly condition: string
  readonly baseline: string
} & (
  | {
      /** The condition's mean score less the baseline's, each against the other. */
      readonly margin: number
      /** The chance of a margin at least as large from relabelling the runs, were the skills no help. */
      readonly p: number
      readonly keep: boolean
    }
  | {
      readonly margin: null
      readonly p: null
      readonly keep: null
      /** Why there is no verdict: whose judgements or runs fell short, and by how much. */
      readonly withheld: string
    }
)

/**
 * Which of the keep rule's tie pair wins, and by what; or no winner, and why.
 */
export type TieVerdict = { readonly pair: readonly [string, string] } & (
  | {
      readonly winner: string
      /** What settled it: the check pass rate, the scores, or the word count when neither is ahead. */
      readonly by: 'checks' | 'score' | 'words'
      /** The first condition's mean score less the second's, each against the other. */
      readonly margin: number
      /** The chance, from relabelling the runs, of a margin as large for the one ahead. */
      readonly p: number
    }
  | { readonly winner: null; readonly withheld: string }
)

/**
 * What the condition more judgements preferred did that the other did not, or why nobody could
 * say. It rests on the judgements between the two alone, and settles nothing.
 */
export type Why = {
  readonly preferred: string
  readonly over: string
  /** The judgements between the two: how many preferred it, and how many gave a verdict. */
  readonly judgements: { readonly preferring: number; readonly readable: number }
} & (WhySummary | { readonly withheld: string })

/** The runs of one harness, model and effort, graded against each other. */
export interface Cohort {
  readonly harness: string
  readonly model: string
  readonly effort: string
  /** The grader's harness and model. */
  readonly grader: string
  /**
   * Why the grader stopped, when it had by the end of this cohort; its judgements from then on
   * are skipped. Null when it hadn't.
   */
  readonly stopped: string | null
  readonly conditions: readonly ConditionSummary[]
  readonly verdicts: readonly KeepVerdict[]
  /** Null when the keep rule names no tie pair, or either of the pair did not run. */
  readonly tie: TieVerdict | null
  /** One for each pair the verdicts settle, less those where neither side was preferred. */
  readonly why: readonly Why[]
  readonly judgements: readonly Judgement[]
}

/** A fixture's graded runs. */
export interface Scorecard {
  readonly fixture: string
  /** The rubric, keep rule, checks and check scripts the runs were graded under, as `registrationOf` digests them. */
  readonly registration: string
  readonly keep: KeepRule
  readonly cohorts: readonly Cohort[]
}

/** A run with its check results. */
export interface CheckedRun {
  readonly run: StoredRun
  readonly checks: readonly CheckResult[]
}

/**
 * The arithmetic mean.
 *
 * @param values - At least one number.
 * @returns Their mean.
 */
function mean(values: readonly number[]): number {
  return values.reduce((sum, value) => sum + value, 0) / values.length
}

/**
 * The middle value, or the mean of the two middle values.
 *
 * @param values - At least one number.
 * @returns The median.
 */
function median(values: readonly number[]): number {
  const sorted = values.toSorted((a, b) => a - b)
  return mean(sorted.slice(Math.floor((sorted.length - 1) / 2), Math.floor(sorted.length / 2) + 1))
}

/**
 * The share of items that pass a test.
 *
 * @param items - The items.
 * @param test - The test.
 * @returns The share, or null for no items.
 */
function share<T>(items: readonly T[], test: (item: T) => boolean): number | null {
  return items.length === 0 ? null : items.filter((item) => test(item)).length / items.length
}

/**
 * The value every item holds.
 *
 * @param values - The items' values.
 * @returns The value, or null when they differ or lack one.
 */
function shared(values: readonly (number | undefined)[]): number | null {
  const [first] = values
  return first !== undefined && values.every((value) => value === first) ? first : null
}

/** What a verdict scores for change A; change B scores one less this. */
const A_POINTS: Readonly<Record<Exclude<Better, null>, number>> = { A: 1, B: 0, tie: 0.5 }

/**
 * Scores each run by its share of pairwise wins, ties counting half; unreadable verdicts don't count.
 *
 * @param judgements - The cohort's verdicts.
 * @returns Each run's points, by run id.
 */
function pointsByRun(judgements: readonly Judgement[]): Map<string, number[]> {
  const points = new Map<string, number[]>()
  const add = (id: string, value: number): void => {
    points.set(id, [...(points.get(id) ?? []), value])
  }
  for (const { a, b, better } of judgements) {
    if (better === null) continue
    add(a, A_POINTS[better])
    add(b, 1 - A_POINTS[better])
  }
  return points
}

/** The conditions of a cohort's runs, by run id. */
type ConditionOf = ReadonlyMap<string, string>

/**
 * Finds a condition's share of wins against each other condition.
 *
 * @param condition - The condition.
 * @param judgements - The cohort's verdicts.
 * @param conditionOf - Each run's condition.
 * @returns The share by the other condition's name, for those with a readable verdict.
 */
function winSharesOf(
  condition: string,
  judgements: readonly Judgement[],
  conditionOf: ConditionOf,
): Record<string, number> {
  const points = new Map<string, number[]>()
  for (const { a, b, better } of judgements) {
    if (better === null) continue
    const isA = conditionOf.get(a) === condition
    const other = conditionOf.get(isA ? b : a)
    if (other === undefined || (!isA && conditionOf.get(b) !== condition)) continue
    const won = isA ? A_POINTS[better] : 1 - A_POINTS[better]
    points.set(other, [...(points.get(other) ?? []), won])
  }
  return Object.fromEntries([...points].map(([other, won]) => [other, mean(won)]))
}

/**
 * Summarises a cohort's runs per condition, in the order conditions first ran.
 *
 * @param runs - The cohort's runs with their check results.
 * @param judgements - The cohort's pairwise verdicts.
 * @returns One summary per condition.
 */
export function summarise(
  runs: readonly CheckedRun[],
  judgements: readonly Judgement[],
): ConditionSummary[] {
  const points = pointsByRun(judgements)
  const conditionOf = new Map(runs.map(({ run }) => [run.id, run.record.condition]))
  const byCondition = Map.groupBy(runs, ({ run }) => run.record.condition)
  return [...byCondition].map(([condition, group]) => {
    const scores = group.flatMap(({ run }) => {
      const mine = points.get(run.id) ?? []
      return mine.length === 0 ? [] : [mean(mine)]
    })
    const spread = scores.length === 0 ? null : Math.max(...scores) - Math.min(...scores)
    const records = group.map(({ run }) => run.record)
    const withSkills = group.filter(({ run }) => run.record.skills.length > 0)
    const known = withSkills.filter(({ run }) => run.activated !== null)
    return {
      condition,
      runs: group.length,
      words: shared(records.map(({ words }) => words)),
      scores,
      meanScore: scores.length === 0 ? null : mean(scores),
      spread,
      winShares: winSharesOf(condition, judgements, conditionOf),
      checkPassRate: share(
        group.flatMap(({ checks }) => checks),
        ({ passed }) => passed,
      ),
      checks: group.map(({ run, checks }) => ({ run: run.id, results: checks })),
      medianTurns: median(records.map(({ turns }) => turns)),
      medianTokens: {
        input: median(
          records.map(({ tokens }) => tokens.input + tokens.cacheRead + tokens.cacheWrite),
        ),
        output: median(records.map(({ tokens }) => tokens.output)),
      },
      activationRate: share(known, ({ run }) => run.activated === true),
      unknownActivations: withSkills.length - known.length,
      reach: skillReach(group.map(({ run }) => run)),
      judgements: countReadable(
        judgements.filter(
          ({ a, b }) => conditionOf.get(a) === condition || conditionOf.get(b) === condition,
        ),
      ),
    }
  })
}

/**
 * Counts judgements, and those that gave a verdict.
 *
 * @param judgements - The judgements.
 * @returns How many there are, and how many are readable.
 */
function countReadable(judgements: readonly Judgement[]): ConditionSummary['judgements'] {
  const readable = judgements.filter(({ better }) => better !== null).length
  return { readable, total: judgements.length }
}

/**
 * Tells whether enough of a condition's judgements gave a verdict to judge it by.
 *
 * @param summary - The condition's summary.
 * @returns True when its readable share reaches {@link MIN_READABLE_SHARE}.
 */
function readableEnough(summary: ConditionSummary): boolean {
  const { judgements } = summary
  return judgements.total > 0 && judgements.readable / judgements.total >= MIN_READABLE_SHARE
}

/** How far one condition is ahead of another, and how likely chance is to put it there. */
interface Lead {
  readonly margin: number
  readonly p: number
}

/** Each of two conditions' lead over the other, negative for the one behind. */
interface Comparison {
  readonly lead: Lead
  readonly reverse: Lead
}

/**
 * Compares two conditions by the judgements between them, unless too few of either's judgements
 * could be read, or they have too few runs for even perfect separation to reach alpha.
 *
 * @param one - A condition's summary.
 * @param other - The summary it is measured against.
 * @param alpha - The highest p-value that counts as more than chance.
 * @returns Both leads, or why there are none.
 */
function compareScores(
  one: ConditionSummary,
  other: ConditionSummary,
  alpha: number,
): Comparison | { readonly withheld: string } {
  const short = [one, other].filter((each) => !readableEnough(each))
  if (short.length > 0) return { withheld: withheldReason(short) }
  const won = one.winShares[other.condition]
  if (won === undefined) {
    return { withheld: `no readable judgement between ${one.condition} and ${other.condition}` }
  }
  const lowest = lowestP([one.runs, other.runs])
  if (lowest > alpha) {
    const counts = `${one.condition} ${one.runs}, ${other.condition} ${other.runs}`
    const reach = `p can reach ${lowest.toFixed(3)} at best, and must be at most ${alpha}`
    return { withheld: `too few runs (${counts}): ${reach}` }
  }
  const pairs = one.runs * other.runs
  const margin = 2 * won - 1
  return {
    lead: { margin, p: permutationP(won * pairs, [one.runs, other.runs]) },
    reverse: { margin: -margin, p: permutationP((1 - won) * pairs, [other.runs, one.runs]) },
  }
}

/**
 * Tells whether a lead is real: as large as the rule's margin, and more than chance would give.
 *
 * @param lead - One condition's lead over another.
 * @param rule - The fixture's keep rule.
 * @returns True when it is.
 */
function isAhead(lead: Lead, rule: KeepRule): boolean {
  return reaches(lead.margin, rule.margin) && lead.p <= alphaOf(rule)
}

/**
 * Says why a verdict is withheld.
 *
 * @param short - The summaries with too few readable judgements.
 * @returns The reason.
 */
function withheldReason(short: readonly ConditionSummary[]): string {
  const counts = short.map(
    ({ condition, judgements }) => `${condition} ${judgements.readable} of ${judgements.total}`,
  )
  return `too few readable judgements (${counts.join(', ')}); needs ${MIN_READABLE_SHARE * 100}%`
}

/**
 * Applies the keep rule to each condition but the baseline: kept when it passes at least as
 * large a share of checks as the baseline and leads it by the margin, with a p-value of at most
 * alpha. No verdict is given when fewer than {@link MIN_READABLE_SHARE} of its or the baseline's
 * judgements could be read, or when they have too few runs to reach alpha.
 *
 * @param conditions - A cohort's summaries.
 * @param rule - The fixture's keep rule.
 * @returns One verdict per condition but the baseline; none when the baseline did not run.
 */
export function keepVerdicts(
  conditions: readonly ConditionSummary[],
  rule: KeepRule,
): KeepVerdict[] {
  const baseline = conditions.find(({ condition }) => condition === rule.baseline)
  if (baseline === undefined) return []
  return conditions
    .filter((summary) => summary !== baseline)
    .map((summary): KeepVerdict => {
      const { condition } = summary
      const compared = compareScores(summary, baseline, alphaOf(rule))
      if ('withheld' in compared) {
        const { withheld } = compared
        return { condition, baseline: rule.baseline, margin: null, p: null, keep: null, withheld }
      }
      const { lead } = compared
      const checksHold = (summary.checkPassRate ?? 0) >= (baseline.checkPassRate ?? 0)
      return {
        condition,
        baseline: rule.baseline,
        margin: lead.margin,
        p: lead.p,
        keep: checksHold && isAhead(lead, rule),
      }
    })
}

/**
 * Settles two conditions by their word counts.
 *
 * @param one - A condition's summary.
 * @param other - The other's.
 * @returns The one with fewer words, or why neither wins.
 */
function shorterOf(
  one: ConditionSummary,
  other: ConditionSummary,
): { readonly winner: string } | { readonly winner: null; readonly withheld: string } {
  if (one.words === null || other.words === null) {
    const uncounted = [one, other].filter(({ words }) => words === null)
    const names = uncounted.map(({ condition }) => condition).join(', ')
    return {
      winner: null,
      withheld: `neither is ahead, and no one word count for the runs of ${names}`,
    }
  }
  if (one.words === other.words) {
    return { winner: null, withheld: `neither is ahead, and both have ${one.words} words` }
  }
  return { winner: one.words < other.words ? one.condition : other.condition }
}

/**
 * Settles two conditions: the one that passes the smaller share of checks loses; else the one
 * ahead by the margin and by more than chance wins; else the one with fewer words wins.
 *
 * @param one - A condition's summary.
 * @param other - The other's.
 * @param rule - The fixture's keep rule, for its margin and alpha.
 * @returns The verdict.
 */
function settle(one: ConditionSummary, other: ConditionSummary, rule: KeepRule): TieVerdict {
  const pair = [one.condition, other.condition] as const
  const compared = compareScores(one, other, alphaOf(rule))
  if ('withheld' in compared) return { pair, winner: null, ...compared }
  const { lead, reverse } = compared
  const settled = { pair, margin: lead.margin, p: Math.min(lead.p, reverse.p) }
  const checksAhead = (one.checkPassRate ?? 0) - (other.checkPassRate ?? 0)
  if (checksAhead !== 0) {
    return { ...settled, winner: checksAhead > 0 ? pair[0] : pair[1], by: 'checks' }
  }
  if (isAhead(lead, rule)) return { ...settled, winner: pair[0], by: 'score' }
  if (isAhead(reverse, rule)) return { ...settled, winner: pair[1], by: 'score' }
  const shorter = shorterOf(one, other)
  return shorter.winner === null
    ? { pair, ...shorter }
    : { ...settled, winner: shorter.winner, by: 'words' }
}

/**
 * Settles the keep rule's tie pair. No winner is given when too few of either's judgements could
 * be read, when they have too few runs to reach alpha, or when the words must settle it and are
 * equal or unknown.
 *
 * @param conditions - A cohort's summaries.
 * @param rule - The fixture's keep rule.
 * @returns The verdict, or null when the rule names no pair or either of it did not run.
 */
export function tieVerdict(
  conditions: readonly ConditionSummary[],
  rule: KeepRule,
): TieVerdict | null {
  const [one, other] = (rule.tie ?? []).map((name) =>
    conditions.find(({ condition }) => condition === name),
  )
  return one === undefined || other === undefined ? null : settle(one, other, rule)
}
