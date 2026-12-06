import type { Rule } from '../rule.ts'
import { SKILL_MD } from '../skill.ts'

/** The spec's optional folders. */
const FOLDERS = new Set(['scripts', 'references', 'assets'])

/** Codex's per-skill policy file, which sets whether the model may invoke the skill itself. */
const HARNESS_POLICY = 'agents/openai.yaml'

/**
 * Whether a file sits where the spec's skill layout allows.
 *
 * @param path - The file's path inside the skill.
 * @returns True when the layout allows it.
 */
function isAllowed(path: string): boolean {
  const slash = path.indexOf('/')
  if (slash === -1) return path === SKILL_MD
  return FOLDERS.has(path.slice(0, slash)) || path === HARNESS_POLICY
}

/**
 * A skill's top level holds only `SKILL.md`, `scripts/`, `references/`, `assets/` and the Codex
 * policy file `agents/openai.yaml`.
 *
 * @param skill - The skill to check.
 * @returns A finding per stray file.
 */
export const topLevelEntries: Rule = (skill) => {
  const stray = new Set(skill.files.filter((path) => !isAllowed(path)))
  return [...stray].map((path) => ({
    skill: skill.folder,
    rule: 'top-level-entries',
    subject: path,
    where: path,
  }))
}
