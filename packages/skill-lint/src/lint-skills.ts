import { readFile } from 'node:fs/promises'
import { join } from 'node:path'

import type { Exec } from './exec.ts'
import type { Finding } from './finding.ts'
import { houseRules } from './house-rules.ts'
import { listSkillDirs } from './list-skill-dirs.ts'
import { loadSkill } from './load-skill.ts'
import { parseGlossary } from './parse-glossary.ts'
import { validateSpec } from './validate-spec.ts'

/**
 * Reads the terms of the glossary beside the skills directory, the repo root's `GLOSSARY.md`.
 *
 * @param skillsDir - The directory holding one folder per skill.
 * @returns The defined terms; none when the file is missing.
 */
async function readGlossary(skillsDir: string): Promise<string[]> {
  const text = await readFile(join(skillsDir, '..', 'GLOSSARY.md'), 'utf8').catch(() => '')
  return parseGlossary(text)
}

/**
 * Checks every skill in a skills directory against the spec (through `skills-ref`) and the house
 * rules, all skills at once. Terms the `GLOSSARY.md` beside the directory defines are exempt from
 * the prose rule.
 *
 * @param skillsDir - The directory holding one folder per skill.
 * @param exec - Runs `skills-ref` and git.
 * @returns How many skills it checked, and every finding, grouped by skill in folder order.
 * @throws SkillLintError `validator-failed` when skills-ref breaks.
 */
export async function lintSkills(
  skillsDir: string,
  exec: Exec,
): Promise<{ readonly skills: number; readonly findings: readonly Finding[] }> {
  const [dirs, glossary] = await Promise.all([listSkillDirs(skillsDir), readGlossary(skillsDir)])
  const rules = houseRules(glossary)
  const perSkill = await Promise.all(
    dirs.map(async (dir) => {
      const [skill, spec] = await Promise.all([loadSkill(dir, exec), validateSpec(dir, exec)])
      return [...spec, ...rules.flatMap((rule) => rule(skill))]
    }),
  )
  return { skills: dirs.length, findings: perSkill.flat() }
}
