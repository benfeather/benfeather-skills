import type { Finding } from './finding.ts'
import type { Skill } from './skill.ts'

/** A house rule: a pure check of one skill, returning every violation it finds. */
export type Rule = (skill: Skill) => readonly Finding[]
