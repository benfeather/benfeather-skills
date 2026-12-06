import { BUDGETS } from '../budgets.ts'
import type { Rule } from '../rule.ts'
import { SKILL_MD } from '../skill.ts'

/**
 * The description fits its budget, since every session loads every skill's description.
 *
 * @param skill - The skill to check.
 * @returns A finding when the description runs over budget.
 */
export const descriptionBudget: Rule = (skill) => {
  const { description } = skill.frontmatter
  if (description === undefined || description.length <= BUDGETS.descriptionChars) return []
  return [
    {
      skill: skill.folder,
      rule: 'description-budget',
      subject: 'description',
      where: SKILL_MD,
      detail: `${description.length} characters, budget ${BUDGETS.descriptionChars}`,
    },
  ]
}
