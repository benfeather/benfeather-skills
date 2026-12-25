import { crossPairInputs, type PairShowing } from './cohort-pairs.ts'
import type { Pair } from './judge-pairs.ts'
import type { JudgementLog } from './judgement-log.ts'
import type { Orders } from './pair-order.ts'
import type { StoredRun } from './read-runs.ts'

/**
 * How many orders a caller asked for each pair to be judged in. Undefined is one, unless the
 * cohort was already judged in both: grading that one again changes nothing.
 */
export type AskedOrders = Orders | undefined

/** A cohort's pairs to judge, and how many orders each is in. */
export interface OrderedPairs {
  readonly orders: Orders
  readonly pairs: readonly Pair[]
}

/** How a cohort's pairs are shown, less their orders, and who judges them into which log. */
export interface PairChoice extends Omit<PairShowing, 'orders'> {
  readonly log: JudgementLog
  /** The grader's harness and model. */
  readonly grader: string
}

/**
 * Lists a cohort's pairs in the orders asked for. A cohort counts as judged in both when the
 * grader was asked for every one of its judgements in both, whether or not it answered, and even
 * where a pair is now shown differently and so is asked about again.
 *
 * @param runs - The cohort's runs.
 * @param choice - How pairs are shown, the grader and its log.
 * @param asked - The orders asked for.
 * @returns The pairs and their orders.
 */
export async function pairsToJudge(
  runs: readonly StoredRun[],
  choice: PairChoice,
  asked: AskedOrders,
): Promise<OrderedPairs> {
  const { log, grader, ...showing } = choice
  const inOrders = async (orders: Orders): Promise<OrderedPairs> => ({
    orders,
    pairs: await crossPairInputs(runs, { ...showing, orders }),
  })
  if (asked !== undefined) return inOrders(asked)
  const both = await inOrders('both')
  return both.pairs.every(({ a, b }) => log.asked({ grader, a, b })) ? both : inOrders('one')
}
