import { describe, expect, it } from 'vitest'

import { BUDGETS } from '../../src/budgets.ts'
import { descriptionBudget } from '../../src/rules/description-budget.ts'
import { descriptionTrigger } from '../../src/rules/description-trigger.ts'
import { nameMatchesFolder } from '../../src/rules/name-matches-folder.ts'
import { skillMdSize } from '../../src/rules/skill-md-size.ts'
import type { Skill } from '../../src/skill.ts'
import { skillOf } from '../fixtures.ts'

const withFrontmatter = (frontmatter: Skill['frontmatter']): Skill => ({
  ...skillOf({}),
  frontmatter,
})
const rules = [nameMatchesFolder, descriptionBudget, descriptionTrigger]

describe('frontmatter rules', () => {
  it('stay quiet when the frontmatter lacks the field, leaving that to skills-ref', () => {
    expect(rules.flatMap((rule) => rule(withFrontmatter({})))).toEqual([])
  })

  it('accept a description exactly at budget', () => {
    const description = 'x'.repeat(BUDGETS.descriptionChars)
    expect(descriptionBudget(withFrontmatter({ description }))).toEqual([])
  })

  it.each([
    'Use when drafting.',
    'Load when your brief says so.',
    'Use for Godot work.',
    'Use it to plan.',
  ])('accept the trigger clause in "%s"', (description) => {
    expect(descriptionTrigger(withFrontmatter({ description }))).toEqual([])
  })

  it('exempt a user-invoked skill from the trigger clause, since no model matches it', () => {
    const description = 'Stops a run cleanly.'
    expect(descriptionTrigger(withFrontmatter({ description }))).toHaveLength(1)
    expect(
      descriptionTrigger(withFrontmatter({ description, disableModelInvocation: true })),
    ).toEqual([])
  })
})

describe('skillMdSize', () => {
  it('passes a skill without SKILL.md, which skills-ref reports', () => {
    expect(skillMdSize(skillOf({ 'references/a.md': 'x' }))).toEqual([])
  })

  it('counts bytes, not characters', () => {
    const text = 'é'.repeat(BUDGETS.skillMdBytes / 2 + 1)
    expect(skillMdSize(skillOf({ 'SKILL.md': text }))).toHaveLength(1)
  })
})
