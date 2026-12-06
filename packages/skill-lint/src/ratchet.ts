import type { RuleId } from './rule-id.ts'

/**
 * The ratchet allowlist: known violations, by skill then rule, each a finding's `subject`. A
 * subject listed twice allows two findings. It may only shrink.
 */
export type Ratchet = {
  readonly [skill: string]: { readonly [rule in RuleId]?: readonly string[] }
}
