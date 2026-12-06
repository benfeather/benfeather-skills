import { readdir } from 'node:fs/promises'
import { join } from 'node:path'

import { describe, expect, it } from 'vitest'

import { houseRules } from '../src/house-rules.ts'
import { lintSkills } from '../src/lint-skills.ts'
import { RULE_IDS } from '../src/rule-id.ts'
import { FIXTURES, loadFixture } from './fixtures.ts'

const validExec = async () => ({ exitCode: 0, output: '' })
const HOUSE_RULE_IDS = RULE_IDS.filter((rule) => rule !== 'spec')

describe('house rules', () => {
  it('passes a skill that breaks none of them', async () => {
    const skill = await loadFixture('clean', 'clean-skill')
    expect(houseRules.flatMap((rule) => rule(skill))).toEqual([])
  })

  it.each(HOUSE_RULE_IDS)('catches the %s fixture', async (rule) => {
    const { findings } = await lintSkills(join(FIXTURES, rule), validExec)
    expect(findings.map((finding) => finding.rule)).toContain(rule)
  })

  it('has a fixture folder for every rule and no fixture without a rule', async () => {
    const folders = await readdir(FIXTURES)
    expect(folders.toSorted()).toEqual([...RULE_IDS, 'clean'].toSorted())
  })
})
