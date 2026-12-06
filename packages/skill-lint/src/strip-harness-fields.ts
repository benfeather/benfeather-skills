import { FRONTMATTER_BLOCK } from './frontmatter-block.ts'
import { HARNESS_FIELDS } from './harness-fields.ts'

/** A line that starts a top-level entry, rather than continuing the one above. */
const TOP_LEVEL = /^\S/u

/** Everything after a key: the colon and the value. */
const KEY_END = /:.*/u

/**
 * Drops each harness field's lines (its key line and any indented continuation) from YAML.
 *
 * @param yaml - The frontmatter's YAML.
 * @returns The YAML without harness fields.
 */
function dropHarnessFields(yaml: string): string {
  let dropping = false
  const kept: string[] = []
  for (const line of yaml.split('\n')) {
    if (TOP_LEVEL.test(line)) dropping = Object.hasOwn(HARNESS_FIELDS, line.replace(KEY_END, ''))
    if (!dropping) kept.push(line)
  }
  return kept.join('\n')
}

/**
 * Removes the harness fields in {@link HARNESS_FIELDS} from a `SKILL.md`'s frontmatter, leaving
 * every other byte as it was, so `skills-ref` judges the rest exactly as written.
 *
 * @param skillMd - The `SKILL.md` text.
 * @returns The text without harness fields; unchanged when it has none or no frontmatter.
 */
export function stripHarnessFields(skillMd: string): string {
  return skillMd.replace(FRONTMATTER_BLOCK, (block, yaml: string) =>
    block.replace(yaml, () => dropHarnessFields(yaml)),
  )
}
