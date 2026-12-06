import type { Rule } from '../rule.ts'
import { SKILL_MD } from '../skill.ts'

/** A sentence that tells the model when to load the skill: "Use when…", "Load when…", "Use for…". */
const TRIGGER =
  /\b(?:Use|Load|Invoke)(?: it| this(?: skill)?)? (?:when|whenever|for|to|after|before|if|on|once)\b/u

/**
 * The description says when to use the skill, which is what the model matches a task against.
 *
 * @param skill - The skill to check.
 * @returns A finding when the description has no trigger clause.
 */
export const descriptionTrigger: Rule = (skill) => {
  const { description } = skill.frontmatter
  if (description === undefined || TRIGGER.test(description)) return []
  return [
    {
      skill: skill.folder,
      rule: 'description-trigger',
      subject: 'description',
      where: SKILL_MD,
      detail: 'no "Use when…" or "Load when…" clause',
    },
  ]
}
