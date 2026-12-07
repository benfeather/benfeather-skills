import { readdir, readFile } from 'node:fs/promises'
import { join } from 'node:path'

import { describe, expect, it } from 'vitest'

import { UNSLOP_RULE_IDS } from '../../src/rule-id.ts'
import { prose } from '../../src/rules/prose.ts'
import { UNSLOP_CHECKS } from '../../src/rules/unslop-checks.ts'
import { FIXTURES, loadFixture } from '../fixtures.ts'

const VIOLATIONS = 'references/violations.md'
const CATALOG = join(
  import.meta.dirname,
  '../../../../skills/writing-for-humans/references/unslop.md',
)

/**
 * Loads the one fixture skill that breaks an unslop rule, with its violation lines.
 *
 * @param rule - The unslop rule id.
 * @returns The skill and the lines of its violations file.
 */
async function violationsOf(rule: string) {
  const [folder = ''] = await readdir(join(FIXTURES, rule))
  const skill = await loadFixture(rule, folder)
  const lines = (skill.markdown.get(VIOLATIONS) ?? '').trimEnd().split('\n')
  return { skill, lines }
}

describe.each(UNSLOP_RULE_IDS)('the %s fixture', (rule) => {
  it('is flagged on every violation line', async () => {
    const { skill, lines } = await violationsOf(rule)
    const flagged = new Set(
      prose([])(skill)
        .filter((finding) => finding.rule === rule)
        .map((finding) => finding.where),
    )
    expect(
      lines.map((_, index) => `${VIOLATIONS}:${index + 1}`).filter((where) => !flagged.has(where)),
    ).toEqual([])
  })

  it('violates every pattern the rule checks', async () => {
    const { lines } = await violationsOf(rule)
    const unmatched = UNSLOP_CHECKS[rule].patterns.filter(
      (pattern) => !lines.some((line) => line.match(pattern) !== null),
    )
    expect(unmatched.map(String)).toEqual([])
  })
})

describe('the unslop catalog', () => {
  it('marks exactly the rules skill-lint enforces', async () => {
    const catalog = await readFile(CATALOG, 'utf8')
    const marked = [...catalog.matchAll(/^(?<rule>\d+)\. .*\[lint\]$/gmu)].map(
      (match) => `unslop-${match.groups?.['rule'] ?? ''}`,
    )
    expect(marked.toSorted()).toEqual([...UNSLOP_RULE_IDS].toSorted())
  })
})
