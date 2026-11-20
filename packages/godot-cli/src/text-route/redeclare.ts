// The declaration half of the text route's edit: add, replace or drop the ext_resource a repointed
// node used to instance.

import { headerField } from '../tscn/header-field.ts'
import type { Header } from '../tscn/headers.ts'
import { tscnTokens, type Token } from '../tscn/tokens.ts'
import { lineBreak } from './line-break.ts'
import { splice } from './splice.ts'

// Removes the tag's line with its line break, and the blank line it would leave doubled.
function removeLine(text: string, span: Pick<Token, 'start' | 'end'>): string {
  const newline = lineBreak(text)
  const end = text.startsWith(newline, span.end) ? span.end + newline.length : span.end
  const removed = splice(text, { start: span.start, end }, '')
  const doubled =
    removed.slice(0, span.start).endsWith(newline + newline) &&
    removed.startsWith(newline, span.start)
  return doubled
    ? splice(removed, { start: span.start, end: span.start + newline.length }, '')
    : removed
}

/**
 * Settles the ext_resource `old` once its node points elsewhere in `text`: kept while anything
 * still references it, dropped otherwise, with the new declaration `line` (when there is one)
 * replacing it or inserted before it.
 */
export function redeclare(text: string, old: Header, line: string | null): string {
  const id = headerField(old, 'id')
  const used = tscnTokens(text).some((token) => token.id === id)
  if (line === null) return used ? text : removeLine(text, old)
  if (!used) return splice(text, old, line)
  return splice(text, { start: old.start, end: old.start }, line + lineBreak(text))
}
