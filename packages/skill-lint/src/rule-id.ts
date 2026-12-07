/**
 * The unslop rules skill-lint enforces, each named for its stable number in the `writing-for-humans`
 * skill's `references/unslop.md`. The rest need judgement.
 */
export const UNSLOP_RULE_IDS = [
  'unslop-3',
  'unslop-5',
  'unslop-7',
  'unslop-8',
  'unslop-9',
  'unslop-13',
  'unslop-18',
  'unslop-19',
  'unslop-20',
  'unslop-22',
  'unslop-23',
  'unslop-24',
  'unslop-26',
  'unslop-31',
  'unslop-33',
] as const

/** One of {@link UNSLOP_RULE_IDS}. */
export type UnslopRuleId = (typeof UNSLOP_RULE_IDS)[number]

/** The checks a finding can come from: `spec` is `skills-ref validate`, the rest are house rules. */
export const RULE_IDS = [
  'spec',
  'name-matches-folder',
  'description-budget',
  'description-trigger',
  'top-level-entries',
  'relative-links',
  'skill-md-size',
  'harness-names',
  'model-names',
  ...UNSLOP_RULE_IDS,
] as const

/** One of {@link RULE_IDS}. */
export type RuleId = (typeof RULE_IDS)[number]

/** CI probe: a deliberate type error. Never merge. */
export const CI_PROBE: number = 'not a number'
