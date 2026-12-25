import type { CountComparison } from './compare-counts.ts'
import type { KeepRule } from './keep-rule.ts'
import type { Orders } from './pair-order.ts'
import type { Recheck } from './rechecks.ts'
import type { ConditionSummary, Judgement, KeepVerdict, TieVerdict, Why } from './scorecard.ts'

/** The runs of one harness, model and effort, graded against each other. */
export interface Cohort {
  readonly harness: string
  readonly model: string
  readonly effort: string
  /** The grader's harness and model. */
  readonly grader: string
  /** How many orders each pair of runs was judged in. */
  readonly orders: Orders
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
  /** The fixture's behaviour counts, for every two conditions; absent when it declares none. */
  readonly counts?: readonly CountComparison[]
}

/** A fixture's graded runs. */
export interface Scorecard {
  readonly fixture: string
  /** The rubric, keep rule, checks, check scripts and counts the runs were graded under, as `registrationOf` digests them. */
  readonly registration: string
  readonly keep: KeepRule
  /** The runs whose checks were amended or replayed after they were first recorded; often none. */
  readonly rechecks: readonly Recheck[]
  readonly cohorts: readonly Cohort[]
}
