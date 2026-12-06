import { basename } from 'node:path'

import type { Exec } from './exec.ts'
import type { Finding } from './finding.ts'
import { SKILL_MD } from './skill.ts'
import { SkillLintError } from './skill-lint-error.ts'
import { withSpecView } from './with-spec-view.ts'

/**
 * The official validator, pinned to a commit of agentskills/agentskills. Its `pyproject.toml`
 * there reads 0.1.0; bump the SHA to take a newer spec.
 */
const SKILLS_REF = [
  'uvx',
  '--quiet',
  '--from',
  'git+https://github.com/agentskills/agentskills@83021e2be457a9b6679148719c1f6074f0ad975e#subdirectory=skills-ref',
  'skills-ref',
] as const

/** skills-ref prints each error as `  - <message>`. */
const ERROR_LINE = '  - '

/**
 * Runs `skills-ref validate` on one skill folder, without the harness fields in
 * `harness-fields.ts`, turning each error it prints into a `spec` finding.
 *
 * @param skillDir - Path to the skill folder.
 * @param exec - Runs the validator.
 * @returns A finding per spec error; none when the skill is valid.
 * @throws SkillLintError `validator-failed` when skills-ref exits non-zero without listing errors.
 */
export async function validateSpec(skillDir: string, exec: Exec): Promise<Finding[]> {
  const { exitCode, output } = await withSpecView(skillDir, (dir) =>
    exec([...SKILLS_REF, 'validate', dir]),
  )
  if (exitCode === 0) return []
  const errors = output
    .split('\n')
    .filter((line) => line.startsWith(ERROR_LINE))
    .map((line) => line.slice(ERROR_LINE.length))
  if (errors.length === 0) {
    throw new SkillLintError('validator-failed', `skills-ref exited ${exitCode}: ${output.trim()}`)
  }
  return errors.map((subject) => ({
    skill: basename(skillDir),
    rule: 'spec',
    subject,
    where: SKILL_MD,
  }))
}
