/** Why the linter itself failed, as opposed to finding a violation. */
export type SkillLintReason = 'validator-failed' | 'git-failed' | 'bad-ratchet'

/** The linter could not run: `skills-ref` or git broke, or the ratchet allowlist is unreadable. */
export class SkillLintError extends Error {
  readonly reason: SkillLintReason

  constructor(reason: SkillLintReason, message: string, options?: ErrorOptions) {
    super(message, options)
    this.name = 'SkillLintError'
    this.reason = reason
  }
}
