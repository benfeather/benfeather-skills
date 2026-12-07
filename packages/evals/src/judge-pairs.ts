import { EvalsError } from './evals-error.ts'
import type { Harness } from './harness.ts'
import { inSequence } from './in-sequence.ts'
import { judge, type JudgeContext } from './judge.ts'
import type { JudgementLog } from './judgement-log.ts'
import type { Judgement } from './scorecard.ts'

/**
 * How many judgements in a row may fail before grading stops. The pilot's healthy scorecards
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

/** Who judges pairs, where their judgements are kept, and what judging reaches. */
export interface PairJudging {
  readonly grader: Harness
  readonly log: JudgementLog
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
 * each new one as it comes, so grading that stops resumes where it left off.
 *
 * @param pairs - The pairs.
 * @param judging - The grader, the log and the context.
 * @returns One judgement per pair, in order.
 * @throws EvalsError `grader-failed`, after recording it, when {@link MAX_FAILURES_IN_A_ROW}
 *   judgements in a row failed, naming the last one's cause.
 */
export function judgePairs(pairs: readonly Pair[], judging: PairJudging): Promise<Judgement[]> {
  const { grader, log, context } = judging
  const label = graderLabel(grader)
  let failures = 0
  return inSequence(pairs, async (pair): Promise<Judgement> => {
    const key = { grader: label, ...pair }
    const recalled = log.recall(key)
    if (recalled !== undefined) return { ...pair, ...recalled }
    const verdict = await judge(pair.input, grader, context)
    await log.record(key, verdict)
    failures = verdict.better === null && verdict.unreadable === 'failed' ? failures + 1 : 0
    if (failures >= MAX_FAILURES_IN_A_ROW) {
      throw new EvalsError(
        'grader-failed',
        `${label} failed ${failures} judgements in a row, so grading stopped with no scorecard; ` +
          `the last: ${verdict.reason}. The judgements so far are in ${log.file}: rerun the ` +
          'scorecard to resume from them',
      )
    }
    return { ...pair, ...verdict }
  })
}
