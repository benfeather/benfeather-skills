/** Why the harness could not run, as opposed to a run that went badly. */
export type EvalsReason =
  | 'bad-fixture'
  | 'bad-condition'
  | 'no-credential'
  | 'command-failed'
  | 'no-runs'
  | 'many-cohorts'
  | 'bad-run'
  | 'failed-run'
  | 'not-registered'
  | 'stray-skills'
  | 'missing-skills'
  | 'no-turn-limit'
  | 'grader-failed'

/** The harness could not run: an input is unreadable, a credential is missing, git failed, or a grader gave no answer to a check. */
export class EvalsError extends Error {
  readonly reason: EvalsReason

  constructor(reason: EvalsReason, message: string, options?: ErrorOptions) {
    super(message, options)
    this.name = 'EvalsError'
    this.reason = reason
  }
}
