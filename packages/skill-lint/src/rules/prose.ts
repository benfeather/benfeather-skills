import type { Finding } from '../finding.ts'
import { proseLines } from '../prose-lines.ts'
import { UNSLOP_RULE_IDS, type UnslopRuleId } from '../rule-id.ts'
import type { Rule } from '../rule.ts'
import type { Skill } from '../skill.ts'
import { UNSLOP_CHECKS } from './unslop-checks.ts'

/** The files whose prose is linted: `SKILL.md` and the Markdown directly in `references/`. */
const LINTED = /^(?:SKILL\.md|references\/[^/]+\.md)$/u
/** The unslop catalog itself, which quotes every pattern it bans. */
const CATALOG = 'references/unslop.md'

/** Every enforced pattern, with the unslop rule it checks and that rule's fix. */
const CHECKS = UNSLOP_RULE_IDS.flatMap((rule) =>
  UNSLOP_CHECKS[rule].patterns.map((pattern) => ({ rule, pattern, fix: UNSLOP_CHECKS[rule].fix })),
)

/** A stretch of a line, from `start` up to `end`. */
type Span = { readonly start: number; readonly end: number }

/**
 * Builds a pattern that finds each glossary term, as a whole word in any case, plural included.
 *
 * @param glossary - The defined terms.
 * @returns The pattern, or undefined when there are no terms.
 */
function termPattern(glossary: readonly string[]): RegExp | undefined {
  if (glossary.length === 0) return undefined
  const terms = glossary.map((term) => term.replaceAll(/[$()*+.?[\\\]^{|}]/gu, '\\$&'))
  return new RegExp(String.raw`\b(?:${terms.join('|')})(?:e?s)?\b`, 'giu')
}

/**
 * Every finding in one line of prose, less the matches a glossary term covers.
 *
 * @param line - The line, reduced to prose.
 * @param terms - The glossary-term pattern, if any.
 * @returns Each finding's rule, matched text and fix.
 */
function lineFindings(
  line: string,
  terms: RegExp | undefined,
): { readonly rule: UnslopRuleId; readonly subject: string; readonly detail: string }[] {
  const covered: Span[] = terms
    ? [...line.matchAll(terms)].map(({ index, 0: text }) => ({
        start: index,
        end: index + text.length,
      }))
    : []
  return CHECKS.flatMap(({ rule, pattern, fix }) =>
    [...line.matchAll(pattern)]
      .filter(({ index }) => !covered.some(({ start, end }) => index >= start && index < end))
      .map(([subject]) => ({ rule, subject, detail: fix })),
  )
}

/**
 * Whether a skill file's prose is linted.
 *
 * @param path - The file's path in the skill.
 * @returns True for `SKILL.md` and top-level references other than the unslop catalog.
 */
function isLinted(path: string): boolean {
  return LINTED.test(path) && path !== CATALOG
}

/**
 * Holds skill prose to the mechanical rules of the `writing-for-humans` skill's unslop catalog.
 * Each finding's rule is `unslop-<number>`, citing the catalog's stable rule number. A term the
 * repo's glossary defines is the project's own word, so it is exempt.
 *
 * @param glossary - The terms the repo's `GLOSSARY.md` defines; empty without one.
 * @returns The rule.
 */
export function prose(glossary: readonly string[]): Rule {
  const terms = termPattern(glossary)
  return (skill: Skill): Finding[] =>
    [...skill.markdown]
      .filter(([path]) => isLinted(path))
      .flatMap(([path, text]) =>
        proseLines(text).flatMap((line, index) =>
          lineFindings(line, terms).map(({ rule, subject, detail }) => ({
            skill: skill.folder,
            rule,
            subject,
            where: `${path}:${index + 1}`,
            detail,
          })),
        ),
      )
}
