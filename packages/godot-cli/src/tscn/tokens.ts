// A .tscn or .tres read as tokens: comments dropped, strings and ExtResource(...) calls kept whole.

/** A span of resource text, its decoded value, and the decoded id when it is an ExtResource(...). */
export type Token = {
  readonly text: string
  readonly value: string
  readonly start: number
  readonly end: number
  readonly id: string | null
}

const quoted = '"(?:[^"\\\\]|\\\\[\\s\\S])*"'
const spacing = '(?:\\s|;[^\\r\\n]*)*'
const resourceCall =
  'ExtResource' + spacing + '\\(' + spacing + '(' + quoted + '|\\d+)' + spacing + '\\)'
const tokenPattern = new RegExp(
  ';[^\\r\\n]*|' + resourceCall + '|' + quoted + '|[A-Za-z0-9_/-]+|[^\\s]',
  'gu',
)
const escapes: Readonly<Record<string, string>> = { b: '\b', f: '\f', n: '\n', r: '\r', t: '\t' }

function decode(value: string): string {
  if (!value.startsWith('"')) return value
  return value
    .slice(1, -1)
    .replaceAll(/\\(u[\da-fA-F]{4}|U[\da-fA-F]{6}|[\s\S])/gu, (_match, escape: string) =>
      escape.length > 1
        ? String.fromCodePoint(Number.parseInt(escape.slice(1), 16))
        : (escapes[escape] ?? escape),
    )
}

/** The text's tokens, comments dropped. */
export function tscnTokens(text: string): readonly Token[] {
  return [...text.matchAll(tokenPattern)].flatMap((match) => {
    const [value, reference] = match
    const start = match.index
    if (value.startsWith(';')) return []
    const id = reference === undefined ? null : decode(reference)
    return [{ text: value, value: decode(value), start, end: start + value.length, id }]
  })
}
