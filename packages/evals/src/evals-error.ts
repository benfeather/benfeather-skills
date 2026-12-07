/** Why the harness could not run, as opposed to a run that went badly. */
export type EvalsReason =
  | 'bad-fixture'
  | 'bad-condition'
  | 'no-credential'
  | 'command-failed'
  | 'no-runs'
  | 'bad-run'
  | 'not-registered'
  | 'stray-skills'
  | 'missing-skills'
  | 'grader-failed'

/** The harness could not run: an input is unreadable, a credential is missing, or git failed. */
export class EvalsError extends Error {
  readonly reason: EvalsReason

  constructor(reason: EvalsReason, message: string, options?: ErrorOptions) {
    super(message, options)
    this.name = 'EvalsError'
    this.reason = reason
  }
}
