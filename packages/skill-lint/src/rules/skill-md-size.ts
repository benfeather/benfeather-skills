import { BUDGETS } from '../budgets.ts'
import type { Rule } from '../rule.ts'
import { SKILL_MD } from '../skill.ts'

/**
 * `SKILL.md` fits its budget, since the whole body loads whenever the skill does.
 *
 * @param skill - The skill to check.
 * @returns A finding when `SKILL.md` runs over budget.
 */
export const skillMdSize: Rule = (skill) => {
  const text = skill.markdown.get(SKILL_MD)
  const bytes = text === undefined ? 0 : Buffer.byteLength(text)
  if (bytes <= BUDGETS.skillMdBytes) return []
  return [
    {
      skill: skill.folder,
      rule: 'skill-md-size',
      subject: SKILL_MD,
      where: SKILL_MD,
      detail: `${bytes} bytes, budget ${BUDGETS.skillMdBytes}`,
    },
  ]
}
