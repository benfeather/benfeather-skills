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
] as const

/** One of {@link RULE_IDS}. */
export type RuleId = (typeof RULE_IDS)[number]
