import { FRONTMATTER_BLOCK } from './frontmatter-block.ts'
import { stripCode } from './strip-code.ts'

/** The frontmatter's `description`, its one prose field; YAML quotes around it are syntax. */
const DESCRIPTION = /^description:\s*(?<quote>["']?)(?<value>.*)\k<quote>\s*$/u

/** Text a reader never sees as prose: HTML comments, link targets, URLs and quoted mentions. */
const NOT_PROSE = [
  /<!--.*?-->/gu,
  /(?<=\])\([^)]*\)/gu,
  /<?https?:\/\/[^\s>)]+>?/gu,
  /"[^"]*"/gu,
]

/**
 * The prose in a frontmatter line: the description's value, unquoted, and nothing else.
 *
 * @param line - A line of the frontmatter.
 * @returns The description, or an empty line.
 */
function frontmatterProse(line: string): string {
  return DESCRIPTION.exec(line)?.groups?.value ?? ''
}

/**
 * The prose of a Markdown document, line by line: code, comments, link targets, URLs and
 * straight-quoted mentions are blanked, and the frontmatter is reduced to its description, so a
 * pattern that matches what remains is a use, not an example. The line count is kept, so line
 * numbers hold.
 *
 * @param text - The Markdown document.
 * @returns Its lines, reduced to prose.
 */
export function proseLines(text: string): string[] {
  const frontmatterLines = FRONTMATTER_BLOCK.exec(text)?.[0].trimEnd().split('\n').length ?? 0
  return stripCode(text).map((line, index) => {
    const unquoted = index < frontmatterLines ? frontmatterProse(line) : line
    return NOT_PROSE.reduce((prose, pattern) => prose.replaceAll(pattern, ' '), unquoted)
  })
}
