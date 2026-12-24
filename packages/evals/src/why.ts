import { dirname, join } from 'node:path'

import { z } from 'zod'

import type { Answer } from './grader-answer.ts'
import { VERDICT_FILE } from './grader-input.ts'
import { inSequence } from './in-sequence.ts'
import { askGrader } from './judge.ts'
import { graderLabel, type PairJudging } from './judge-pairs.ts'
import type { Judgement, KeepVerdict, TieVerdict, Why } from './scorecard.ts'
import { recallWhy, recordWhy, WHY_LOG_FILE, type WhySummary } from './why-log.ts'

/** The most lines a why has. */
const MAX_LINES = 6

const ANSWER_SCHEMA = z.object({
  why: z.array(z.object({ did: z.string(), reasons: z.array(z.number()) })),
})

/** Two conditions, the one more judgements preferred first, and how the judgements between them went. */
interface Preference {
  readonly preferred: string
  readonly over: string
  readonly judgements: { readonly preferring: number; readonly readable: number }
  /** Each reason given for preferring it, with the letter it was shown as. */
  readonly reasons: readonly { readonly shownAs: 'A' | 'B'; readonly reason: string }[]
}

/**
 * Finds which of two conditions more judgements between them preferred.
 *
 * @param pair - The conditions.
 * @param judgements - The cohort's judgements.
 * @param conditionOf - Each run's condition, by run id.
 * @returns The preference, or undefined when neither was preferred more often.
 */
function preferenceOf(
  pair: readonly [string, string],
  judgements: readonly Judgement[],
  conditionOf: ReadonlyMap<string, string>,
): Preference | undefined {
  const [one, other] = pair
  const readable = judgements.flatMap(({ a, b, better, reason }) => {
    const [shownA, shownB] = [conditionOf.get(a), conditionOf.get(b)]
    const between = (shownA === one && shownB === other) || (shownA === other && shownB === one)
    return between && better !== null
      ? [{ winner: { A: shownA, B: shownB, tie: undefined }[better], shownAs: better, reason }]
      : []
  })
  const reasonsFor = (condition: string): Preference['reasons'] =>
    readable.flatMap(({ winner, shownAs, reason }) =>
      winner === condition && shownAs !== 'tie' ? [{ shownAs, reason }] : [],
    )
  const [forOne, forOther] = [reasonsFor(one), reasonsFor(other)]
  if (forOne.length === forOther.length) return undefined
  const [preferred, over, reasons] =
    forOne.length > forOther.length ? [one, other, forOne] : [other, one, forOther]
  const counts = { preferring: reasons.length, readable: readable.length }
  return { preferred, over, judgements: counts, reasons }
}

/**
 * Builds the question a grader is asked: the reasons, numbered, with no condition named, since
 * the grader that gave them knew none.
 *
 * @param reasons - Each reason for preferring the preferred side.
 * @returns The grader's whole input.
 */
function whyInput(reasons: Preference['reasons']): string {
  const numbered = reasons.map(
    ({ shownAs, reason }, index) =>
      `${index + 1}. (preferred: ${shownAs}) ${reason.replaceAll(/\s+/gu, ' ')}`,
  )
  return `Reviewers compared changes to a repository two at a time, for one task. Below is each reason given for preferring a change from group P over one from group Q. In each, the letter in brackets is the change from group P; the other letter is from group Q.

<reasons>
${numbered.join('\n')}
</reasons>

Say what the changes of group P did that those of group Q did not, in at most ${MAX_LINES} points. Make each point one concrete difference, not a general verdict, and merge points that say the same thing. Where group P was preferred for lacking a fault, name the fault. Word a point so it reads on its own after "it", in at most 25 words, without the letters or the groups' names. For each point, list the number of every reason that gives it.

Write your answer to \`${VERDICT_FILE}\` in the current folder, as JSON and nothing else:
{"why": [{"did": "<the point>", "reasons": [<numbers>]}]}
Run, fetch and edit nothing else.
`
}

/**
 * Turns a grader's answer into a why's lines, counting each point's reasons here rather than
 * trusting the grader to count: one it cites twice, or that doesn't exist, adds nothing.
 *
 * @param answer - The grader's answer.
 * @param given - How many reasons it was given.
 * @returns The lines, the most given first, or why there are none.
 */
function summaryOf(
  answer: Answer<z.infer<typeof ANSWER_SCHEMA>>,
  given: number,
): WhySummary | { readonly withheld: string } {
  if (answer.value === null) return { withheld: answer.reason }
  const lines = answer.value.why
    .map(({ did, reasons }) => ({
      did: did.replaceAll(/\s+/gu, ' ').trim(),
      judgements: Array.from({ length: given }, (_, index) => index + 1).filter((number) =>
        reasons.includes(number),
      ).length,
    }))
    .filter(({ judgements }) => judgements > 0)
    .toSorted((a, b) => b.judgements - a.judgements)
    .slice(0, MAX_LINES)
  if (lines.length === 0) return { withheld: "the grader's answer cites no judgement" }
  return { lines, costUsd: answer.costUsd }
}

/**
 * Sums up why one condition was preferred, from the log when it was asked before.
 *
 * @param reasons - The reasons for preferring it.
 * @param judging - The grader, its log and what it reaches.
 * @returns The summary, or why there is none; a grader that has stopped isn't asked.
 */
async function summarise(
  reasons: Preference['reasons'],
  judging: PairJudging,
): Promise<WhySummary | { readonly withheld: string }> {
  const { grader, log, stops, context } = judging
  const label = graderLabel(grader)
  const file = join(dirname(log.file), WHY_LOG_FILE)
  const input = whyInput(reasons)
  const recalled = await recallWhy(file, label, input)
  if (recalled !== undefined) return recalled
  if (stops.has(label)) return { withheld: `${label} had stopped` }
  const summary = summaryOf(await askGrader(input, ANSWER_SCHEMA, grader, context), reasons.length)
  if ('lines' in summary) await recordWhy(file, label, input, summary)
  return summary
}

/** What a cohort's judging settled. */
export interface Settled {
  readonly verdicts: readonly KeepVerdict[]
  readonly tie: TieVerdict | null
  readonly judgements: readonly Judgement[]
}

/**
 * Says, for each pair of conditions a cohort settles, what the side more judgements preferred
 * did that the other did not, summed up by the cohort's grader from the reasons its judgements
 * recorded. Each summary is kept beside the judgement log, so a scorecard made again pays for none.
 *
 * @param settled - The cohort's verdicts and judgements.
 * @param conditionOf - Each run's condition, by run id.
 * @param judging - The grader, its log and what it reaches.
 * @returns One why per pair, less those where neither side was preferred.
 */
export function whysOf(
  settled: Settled,
  conditionOf: ReadonlyMap<string, string>,
  judging: PairJudging,
): Promise<Why[]> {
  const { verdicts, tie, judgements } = settled
  const pairs = [
    ...verdicts.map(({ condition, baseline }) => [condition, baseline] as const),
    ...(tie === null ? [] : [tie.pair]),
  ]
  const preferences = pairs.flatMap((pair) => preferenceOf(pair, judgements, conditionOf) ?? [])
  return inSequence(preferences, async ({ reasons, ...preference }) => ({
    ...preference,
    ...(await summarise(reasons, judging)),
  }))
}
