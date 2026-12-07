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
  it.each(['clean-skill', 'user-invoked'])('passes the clean %s fixture', async (folder) => {
    const skill = await loadFixture('clean', folder)
    expect(houseRules([]).flatMap((rule) => rule(skill))).toEqual([])
  })

  it.each(HOUSE_RULE_IDS)('catches the %s fixture', async (rule) => {
    const { findings } = await lintSkills(join(FIXTURES, rule), validExec)
    expect(findings.map((finding) => finding.rule)).toContain(rule)
  })

  it('has a fixture folder for every rule and no fixture without a rule', async () => {
    const entries = await readdir(FIXTURES, { withFileTypes: true })
    const folders = entries.filter((entry) => entry.isDirectory()).map((entry) => entry.name)
    expect(folders.toSorted()).toEqual([...RULE_IDS, 'clean'].toSorted())
  })
})
