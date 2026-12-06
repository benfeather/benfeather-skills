import type { Exec } from './exec.ts'
import type { Finding } from './finding.ts'
import { houseRules } from './house-rules.ts'
import { listSkillDirs } from './list-skill-dirs.ts'
import { loadSkill } from './load-skill.ts'
import { validateSpec } from './validate-spec.ts'

/**
 * Checks every skill in a skills directory against the spec (through `skills-ref`) and the house
 * rules, all skills at once.
 *
 * @param skillsDir - The directory holding one folder per skill.
 * @param exec - Runs `skills-ref`.
 * @returns How many skills it checked, and every finding, grouped by skill in folder order.
 * @throws SkillLintError `validator-failed` when skills-ref breaks.
 */
export async function lintSkills(
  skillsDir: string,
  exec: Exec,
): Promise<{ readonly skills: number; readonly findings: readonly Finding[] }> {
  const dirs = await listSkillDirs(skillsDir)
  const perSkill = await Promise.all(
    dirs.map(async (dir) => {
      const [skill, spec] = await Promise.all([loadSkill(dir), validateSpec(dir, exec)])
      return [...spec, ...houseRules.flatMap((rule) => rule(skill))]
    }),
  )
  return { skills: dirs.length, findings: perSkill.flat() }
}
