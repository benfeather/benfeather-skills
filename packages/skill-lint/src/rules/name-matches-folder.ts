import type { Rule } from '../rule.ts'
import { SKILL_MD } from '../skill.ts'

/**
 * The frontmatter `name` matches the skill's folder, which is how harnesses find it.
 *
 * @param skill - The skill to check.
 * @returns A finding when the name differs from the folder.
 */
export const nameMatchesFolder: Rule = (skill) => {
  const { name } = skill.frontmatter
  if (name === undefined || name === skill.folder) return []
  return [
    {
      skill: skill.folder,
      rule: 'name-matches-folder',
      subject: name,
      where: SKILL_MD,
      detail: `name "${name}" differs from folder "${skill.folder}"`,
    },
  ]
}
