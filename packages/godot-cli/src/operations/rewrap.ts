/** A comment line: the line itself, its marker with the space after it, and the text after that. */
import { present } from '../core/narrow.ts'
interface CommentLine {
  readonly line: string
  readonly prefix: string
  readonly body: string
}

const COLUMNS = 100
const listMarker = /^([-*]|\d+\.) /u

/** The line's width with tabs as four columns. */
function width(text: string): number {
  return text.replaceAll('\t', '    ').length
}

/**
 * Whether a comment line continues the list item the paragraph holds (`## - ` or `## 1. `): it is
 * indented by exactly the item's marker, so the item reflows whole rather than leaving its
 * continuation behind as an orphan line. Other indented lines stay code examples.
 */
function continuesItem(paragraph: readonly CommentLine[], prefix: string, body: string): boolean {
  const head = paragraph[0]
  if (head === undefined || head.prefix !== prefix) return false
  const hanging = listMarker.exec(head.body)?.[0].length
  const indent = (/^ */u.exec(body)?.[0] ?? '').length
  return hanging !== undefined && indent === hanging && /^\S/u.test(body.slice(indent))
}

/** The paragraph as it is when it fits, else its words refilled under its first line's marker. */
function reflow(paragraph: readonly CommentLine[]): string[] {
  if (paragraph.every((p) => width(p.line) <= COLUMNS)) return paragraph.map((p) => p.line)
  const { prefix, body } = present(paragraph[0], 'a line')
  const hanging = listMarker.exec(body)?.[0].length ?? 0
  const words = paragraph
    .map((p) => p.body.trim())
    .join(' ')
    .split(/\s+/u)
  const lines: string[] = []
  let line = prefix
  for (const word of words) {
    if (line !== prefix && width(`${line} ${word}`) > COLUMNS) {
      lines.push(line)
      line = prefix + ' '.repeat(hanging) + word
    } else line += (line.endsWith(' ') ? '' : ' ') + word
  }
  lines.push(line)
  return lines
}

/**
 * What a line is to the rewrap: inside or opening a codeblock, a list item's continuation, a line
 * kept as it is (not a comment, blank, indented code, a runner directive), or prose to reflow.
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
  if (body.trim() === '' || /^\s|^[\w.-]+(?:\.sh)?: /u.test(body)) return 'kept'
  return 'prose'
}

/** A line's comment marker (`#` or `##` after any tabs), if it is a comment, and the text after it. */
function parseLine(line: string): { marker: string | undefined; body: string } {
  const match = /^(\t*##?)(?: (.*)|$)/u.exec(line)
  return { marker: match?.[1], body: match?.[2] ?? '' }
}

/** Whether a prose line starts a paragraph of its own: another marker's, or a list item. */
function startsParagraph(paragraph: readonly CommentLine[], prefix: string, body: string): boolean {
  return paragraph[0]?.prefix !== prefix || listMarker.test(body)
}

// Reflow only long comment paragraphs. Preserve code examples, list items and runner directives.
export function rewrapComments(text: string): string {
  const result: string[] = []
  let paragraph: CommentLine[] = []
  let inCode = false
  const flush = () => {
    result.push(...reflow(paragraph))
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
