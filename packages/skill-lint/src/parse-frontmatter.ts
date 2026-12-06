import { z } from 'zod'

import type { Frontmatter } from './skill.ts'

const BLOCK = /^---\r?\n([\s\S]*?)\r?\n---(?:\r?\n|$)/u
const FIELDS = z.record(z.string(), z.unknown())

/**
 * Keeps a field only when it is a string.
 *
 * @param value - The parsed YAML value.
 * @returns The string, or undefined.
 */
const text = (value: unknown): string | undefined => (typeof value === 'string' ? value : undefined)

/**
 * Reads the fields the house rules need from a `SKILL.md`. A missing, malformed or mistyped field
 * reads as absent: `skills-ref validate` reports those, so the house rules stay quiet.
 *
 * @param skillMd - The `SKILL.md` text, if the file exists.
 * @returns The fields found.
 */
export function parseFrontmatter(skillMd: string | undefined): Frontmatter {
  const block = skillMd?.match(BLOCK)?.[1]
  if (block === undefined) return {}
  let yaml: unknown
  try {
    yaml = Bun.YAML.parse(block)
  } catch {
    return {}
  }
  const fields = FIELDS.safeParse(yaml)
  if (!fields.success) return {}
  return { name: text(fields.data['name']), description: text(fields.data['description']) }
}
