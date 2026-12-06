import type { Finding } from './finding.ts'
import type { RuleId } from './rule-id.ts'
import type { Skill } from './skill.ts'

/**
 * Every match of the patterns in one line.
 *
 * @param line - The line to scan.
 * @param patterns - Global regular expressions.
 * @returns The matched text, pattern by pattern.
 */
function matchesIn(line: string, patterns: readonly RegExp[]): string[] {
  return patterns.flatMap((pattern) => [...line.matchAll(pattern)].map(([match]) => match))
}

/**
 * Finds every match of the given patterns in a skill's Markdown, code blocks included, as one
 * finding per match whose subject is the matched text.
 *
 * @param skill - The skill to scan.
 * @param rule - The rule the findings belong to.
 * @param patterns - Global regular expressions for the banned terms.
 * @returns A finding per match, with its `path:line`.
 */
export function findTerms(skill: Skill, rule: RuleId, patterns: readonly RegExp[]): Finding[] {
  return [...skill.markdown].flatMap(([path, text]) =>
    text.split('\n').flatMap((line, index) =>
      matchesIn(line, patterns).map((subject) => ({
        skill: skill.folder,
        rule,
        subject,
        where: `${path}:${index + 1}`,
      })),
    ),
  )
}
