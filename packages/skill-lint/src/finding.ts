import type { RuleId } from './rule-id.ts'

/**
 * One violation in one skill. `subject` names it stably (no line numbers), so the ratchet
 * allowlist still matches it after unrelated edits; `where` and `detail` are for the reader only.
 */
export type Finding = {
  readonly skill: string
  readonly rule: RuleId
  readonly subject: string
  readonly where?: string
  readonly detail?: string
}
