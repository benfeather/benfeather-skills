import { findTerms } from '../find-terms.ts'
import type { Rule } from '../rule.ts'

/** Model ids and family names. Bare family names match only capitalised, as names. */
const PATTERNS = [
  /\bclaude-(?:opus|sonnet|haiku|fable|instant|\d)[\w.-]*/giu,
  /\b(?:gpt|gemini)-[\w.-]+/giu,
  /\b(?:Opus|Sonnet|Haiku|Fable|Sol|Luna|Terra|Gemini)\b/gu,
]

/**
 * Skills name a tier (`fast`, `standard`, `deep`), never a model: the tier→model map lives in
 * Dotfiles.
 *
 * @param skill - The skill to check.
 * @returns A finding per model name, with its line.
 */
export const modelNames: Rule = (skill) => findTerms(skill, 'model-names', PATTERNS)
