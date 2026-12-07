/** A skill folder as the rules see it, read once from disk. */
export type Skill = {
  /** The folder's name, which the frontmatter `name` must match. */
  readonly folder: string
  /** Every file in the folder that ships (none git ignores), as sorted POSIX paths relative to it. */
  readonly files: readonly string[]
  /** The text of each Markdown file, keyed by its path in `files`. */
  readonly markdown: ReadonlyMap<string, string>
  /** The frontmatter fields the house rules read. */
  readonly frontmatter: Frontmatter
}

/** The frontmatter fields the house rules read; absent when missing or malformed. */
export type Frontmatter = {
  readonly name?: string | undefined
  readonly description?: string | undefined
  /** Claude Code's flag for a skill only the user invokes; see `harness-fields.ts`. */
  readonly disableModelInvocation?: boolean | undefined
}

/** The file every skill is defined by. */
export const SKILL_MD = 'SKILL.md'
