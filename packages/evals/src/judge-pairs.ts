import type { Harness } from './harness.ts'
import { inSequence } from './in-sequence.ts'
import { judge, type JudgeContext } from './judge.ts'
import type { JudgementLog } from './judgement-log.ts'
import type { Judgement, Skipped } from './scorecard.ts'

/**
 * How many judgements in a row a grader may fail before it is stopped. The pilot's healthy scorecards
 * lost 1 judgement in 108, so three failures in a row by chance are about one in a million;
 * once a usage limit hit, every judgement after it failed, so three spends little on a dead grader.
 */
export const MAX_FAILURES_IN_A_ROW = 3

/** Two runs to judge, as changes A and B, and the grader's whole input. */
export interface Pair {
  readonly a: string
  readonly b: string
  readonly input: string
}

/**
 * Why each stopped grader stopped, by its {@link graderLabel}. A grader that hasn't stopped is
 * absent. Shared across a fixture's cohorts, so a stopped grader is asked nothing more.
 */
export type GraderStops = Map<string, string>

/** Who judges pairs, where their judgements are kept, which graders stopped, and what judging reaches. */
export interface PairJudging {
  readonly grader: Harness
  readonly log: JudgementLog
  readonly stops: GraderStops
  readonly context: JudgeContext
}

/**
 * Names a grader by its harness and model.
 *
 * @param grader - The grader's harness.
 * @returns Its name, as the scorecard and the judgement log record it.
 */
export function graderLabel(grader: Harness): string {
  return `${grader.name} ${grader.models.standard}`
}

/**
 * Judges each pair in turn, reusing the log's verdict for a pair it already holds and recording
 * each new one as it comes, so a rerun asks only for what is missing. Once the grader fails
 * {@link MAX_FAILURES_IN_A_ROW} judgements in a row it is stopped, with the last one's cause,
 * and every pair it would judge after that is skipped.
 *
 * @param pairs - The pairs.
 * @param judging - The grader, the log, the stops and the context.
 * @returns One judgement per pair, in order.
 */
export function judgePairs(pairs: readonly Pair[], judging: PairJudging): Promise<Judgement[]> {
  const { grader, log, stops, context } = judging
  const label = graderLabel(grader)
  let failures = 0
  return inSequence(pairs, async (pair): Promise<Judgement> => {
    const key = { grader: label, ...pair }
    const recalled = log.recall(key)
    if (recalled !== undefined) return { ...pair, ...recalled }
    if (stops.has(label)) return { ...pair, ...skipped(label) }
    const judged = await judge(pair.input, grader, context)
    await log.record(key, judged)
    const { verdict } = judged
    failures = verdict.better === null && verdict.unreadable === 'failed' ? failures + 1 : 0
    if (failures >= MAX_FAILURES_IN_A_ROW) {
      stops.set(label, `failed ${failures} judgements in a row; the last: ${verdict.reason}`)
    }
    return { ...pair, ...verdict }
  })
}

/**
 * The judgement of a pair a stopped grader was not asked for.
 *
 * @param label - The grader's label.
 * @returns The skipped verdict.
 */
function skipped(label: string): Skipped {
  return { better: null, unreadable: 'skipped', reason: `not asked: ${label} had stopped` }
}
