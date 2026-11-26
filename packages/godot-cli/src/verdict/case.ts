// The shapes the verdict module takes and gives (GLOSSARY.md: case, verdict).

/** Why a case failed: its point, the measured value against its bound, when, and the engine's lines. */
export type Failure = {
  /** What failed: an assertion, a check's name, a body point and fault kind. */
  readonly point: string
  /** The worst value, with its unit. */
  readonly measured?: string
  /** The bound it broke. */
  readonly bound?: string
  /** When in the run: "2.4 s", "frame 144". */
  readonly at?: string
  /** The engine's own lines, kept short. */
  readonly text?: string
}

/** One thing a run checks and gives its own pass or fail. */
export type Case = {
  readonly name: string
  readonly ok: boolean
  readonly seconds?: number
  readonly failure?: Failure
  /** A command that runs this case alone. */
  readonly replay?: string
  /**
   * False for a run-wide problem (a hang, a leak at exit, a bad exit): it fails the run, and the
   * tally names it with its point beside the counted cases rather than counting it as one.
   */
  readonly counted?: false
}

/** A run's cases, with what it meant to run. */
export type Run = {
  /** What one case is called: "test", "scenario run", "step", "seed", "case". */
  readonly noun: string
  readonly cases: readonly Case[]
  /** How many cases the run meant to report; fewer fails. */
  readonly expected?: number
  /** Passed cases kept only as a count. */
  readonly passedUnnamed?: number
  /**
   * Why running nothing is right here: the reason a selection by change gave. Absent when the
   * caller named what to run.
   */
  readonly nothingToRun?: string
}

/** A run's outcome over its cases (ADR 0001). */
export type Outcome = 'passed' | 'failed' | 'nothing ran'

/** A run's verdict: its outcome, its tally line, its failed cases and their text. */
export type Verdict = {
  readonly outcome: Outcome
  /** "1 of 2 tests passed; FAIL exit: hung; FAIL …; ok …", or "nothing ran: <why>". */
  readonly line: string
  readonly failures: readonly Case[]
  /** The line, then the first 10 failures in full and how many more. */
  readonly text: string
}
