import { present } from '../core/narrow.ts'
import { lineWidth, type LintConfig } from './line-limit.ts'

/** A comment line: the line itself, its marker with the space after it, and the text after that. */
type CommentLine = Readonly<{ line: string; prefix: string; body: string }>

const listMarker = /^([-*]|\d+\.) /u

// Lines kept as they are: a runner directive (`## two_copies.sh: …`), a gdlint or gdformat
// directive, and a doc comment tag (`## @tutorial(…): url`), which must stay on one line.
const keptLine = /^[\w.-]+\.sh: |^gd(?:lint|format)\s*:|^@\w/u

// A word the rewrap never splits: a run of text outside spaces, where a `[code]` span, a backtick
// span or a BBCode tag with arguments (`[method foo]`, `[url=…]`) counts as text whatever its spaces.
const word = /(?:\[code\].*?\[\/code\]|`[^`]*`|\[[^\][]*\]|\S)+/gu

/**
 * Whether a comment line continues the list item the paragraph holds (`## - ` or `## 1. `): it is
 * indented by exactly the item's marker, so the item reflows whole rather than leaving its
 * continuation behind as an orphan line. Other indented lines stay code examples.
 * @param paragraph - The paragraph.
 * @param prefix - The prefix.
 * @param body - The body.
 * @returns Whether a comment line continues the list item the paragraph holds.
 */
function continuesItem(paragraph: readonly CommentLine[], prefix: string, body: string): boolean {
  const head = paragraph[0]
  if (head === undefined || head.prefix !== prefix) return false
  const hanging = listMarker.exec(head.body)?.[0].length
  const indent = body.length - body.replace(/^ +/u, '').length
  return hanging !== undefined && indent === hanging && /^\S/u.test(body.slice(indent))
}

/**
 * The longest run of `words` from the front that fits after `lead`, at least one, and the rest.
 * @param lead - The lead.
 * @param words - The words.
 * @param lint - The lint.
 * @returns The longest run of `words` from the front that fits after `lead`, at least one, and the
 *   rest.
 */
function fill(
  lead: string,
  words: readonly string[],
  lint: LintConfig,
): readonly [line: string, rest: readonly string[]] {
  let line = lead + present(words[0], 'a word')
  let taken = 1
  for (const next of words.slice(1)) {
    if (lineWidth(`${line} ${next}`, lint) > lint['max-line-length']) break
    line += ` ${next}`
    taken++
  }
  return [line, words.slice(taken)]
}

/**
 * The paragraph with each over-long line's overflow carried onto the start of the next, hanging
 * under a list item's marker, and new lines only past its end. Lines before the first over-long
 * one, and lines after the carry runs out, stay as they are, so the diff is the lines that had to
 * move. A word longer than the line (a URL) keeps a line of its own, past the limit.
 * @param paragraph - The paragraph.
 * @param lint - The lint.
 * @returns The paragraph with each over-long line's overflow carried onto the start of the next.
 */
function reflow(paragraph: readonly CommentLine[], lint: LintConfig): string[] {
  const { prefix, body } = present(paragraph[0], 'a line')
  const hang = prefix + ' '.repeat(listMarker.exec(body)?.[0].length ?? 0)
  const lines: string[] = []
  let carry: readonly string[] = []
  for (const [index, p] of paragraph.entries()) {
    if (carry.length === 0 && lineWidth(p.line, lint) <= lint['max-line-length']) {
      lines.push(p.line)
      continue
    }
    const [line, rest] = fill(
      index === 0 ? prefix : hang,
      [...carry, ...present(p.body.match(word), "a paragraph line's words")],
      lint,
    )
    lines.push(line)
    carry = rest
  }
  while (carry.length > 0) {
    const [line, rest] = fill(hang, carry, lint)
    lines.push(line)
    carry = rest
  }
  return lines
}

/**
 * What a line is to the rewrap: inside or opening a codeblock, a list item's continuation, a line
 * kept as it is (not a comment, blank, indented code, a directive or doc tag), or prose to reflow.
 * @param inCode - Whether in code.
 * @param marker - The marker.
 * @param body - The body.
 * @param paragraph - The paragraph.
 * @returns What a line is to the rewrap.
 */
function lineKind(
  inCode: boolean,
  marker: string | undefined,
  body: string,
  paragraph: readonly CommentLine[],
): 'code' | 'continuation' | 'kept' | 'prose' {
  if (inCode || body.startsWith('[codeblock]')) return 'code'
  if (marker === undefined) return 'kept'
  if (continuesItem(paragraph, marker + ' ', body)) return 'continuation'
  if (body.trim() === '' || /^\s/u.test(body) || keptLine.test(body)) return 'kept'
  return 'prose'
}

/**
 * A line's comment marker (`#` or `##` after any tabs), if it is a comment, and the text after it.
 * @param line - The line.
 * @returns A line's comment marker.
 */
function parseLine(line: string): { marker: string | undefined; body: string } {
  const match = /^(\t*##?)(?: (.*)|$)/u.exec(line)
  return { marker: match?.[1], body: match?.[2] ?? '' }
}

/**
 * Whether a prose line starts a paragraph of its own: another marker's, or a list item.
 * @param paragraph - The paragraph.
 * @param prefix - The prefix.
 * @param body - The body.
 * @returns Whether a prose line starts a paragraph of its own.
 */
function startsParagraph(paragraph: readonly CommentLine[], prefix: string, body: string): boolean {
  return paragraph[0]?.prefix !== prefix || listMarker.test(body)
}

/**
 * The text with each own-line comment that runs past gdlint's max-line-length wrapped within it,
 * keeping its marker and indentation. Code examples, codeblocks, directives, doc tags and comments
 * after code stay as they are.
 *
 * @param text - A GDScript file's text.
 * @param lint - The project's gdlint settings, which set the limit and a tab's width.
 * @returns The rewrapped text, or `text` itself when nothing ran past the limit.
 */
export function rewrapComments(text: string, lint: LintConfig): string {
  const result: string[] = []
  let paragraph: CommentLine[] = []
  let inCode = false
  const flush = () => {
    if (paragraph.length > 0) result.push(...reflow(paragraph, lint))
    paragraph = []
  }
  for (const line of text.split('\n')) {
    const { marker, body } = parseLine(line)
    const prefix = `${marker} `
    switch (lineKind(inCode, marker, body, paragraph)) {
      case 'code':
        flush()
        result.push(line)
        inCode = !body.startsWith('[/codeblock]')
        break
      case 'kept':
        flush()
        result.push(line)
        break
      case 'continuation':
        paragraph.push({ line, prefix, body })
        break
      case 'prose':
        if (startsParagraph(paragraph, prefix, body)) flush()
        paragraph.push({ line, prefix, body })
        break
    }
  }
  flush()
  return result.join('\n')
}
