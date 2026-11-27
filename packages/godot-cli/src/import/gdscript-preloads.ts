// The paths a GDScript's source preloads: each preload() call in its code, never in a comment or a
// string, whose argument is a string literal or a string constant the script declares.

/** One token of GDScript source: a name or number, a string literal's value, or a symbol. */
type Token = {
  readonly kind: 'name' | 'string' | 'symbol'
  readonly text: string
  readonly line: number
}

const quotes = new Set(['"', "'"])
// Sticky, so a match starts where the scan is.
const word = /\w+/uy

/** Where a string literal opening at `start` ends, and its value; raw strings keep backslashes. */
function readString(source: string, start: number, raw: boolean): { end: number; value: string } {
  const triple = source.charAt(start).repeat(3)
  const delimiter = source.startsWith(triple, start) ? triple : source.charAt(start)
  let value = ''
  let i = start + delimiter.length
  while (i < source.length && !source.startsWith(delimiter, i)) {
    const escaped = !raw && source.charAt(i) === '\\'
    value += source.charAt(escaped ? i + 1 : i)
    i += escaped ? 2 : 1
  }
  return { end: i + delimiter.length, value }
}

/**
 * The token starting at `at` and where it ends; a comment or whitespace is a token of no kind,
 * which tokens drops.
 */
function tokenAt(source: string, at: number): { kind?: Token['kind']; text: string; end: number } {
  const char = source.charAt(at)
  const raw = char === 'r' && quotes.has(source.charAt(at + 1))
  if (quotes.has(char) || raw) {
    const { end, value } = readString(source, raw ? at + 1 : at, raw)
    return { kind: 'string', text: value, end }
  }
  if (char === '#') {
    const end = source.indexOf('\n', at)
    return { text: '', end: end === -1 ? source.length : end }
  }
  word.lastIndex = at
  const name = word.exec(source)?.[0]
  if (name !== undefined) return { kind: 'name', text: name, end: at + name.length }
  return /\s/u.test(char) ? { text: '', end: at + 1 } : { kind: 'symbol', text: char, end: at + 1 }
}

/** The source's tokens, comments and whitespace dropped, each with its line. */
function tokens(source: string): Token[] {
  const found: Token[] = []
  let line = 1
  for (let at = 0; at < source.length;) {
    const { kind, text, end } = tokenAt(source, at)
    if (kind !== undefined) found.push({ kind, text, line })
    line += source.slice(at, end).split('\n').length - 1
    at = end
  }
  return found
}

/**
 * Where the value of the `const` declaration at `at` starts: after `=`, `:=` or `: Type =`;
 * undefined when the tokens there aren't one.
 */
function valueIndex(list: readonly Token[], at: number): number | undefined {
  const after = textAt(list, at + 2)
  if (after === '=') return at + 3
  if (after !== ':') return undefined
  if (textAt(list, at + 3) === '=') return at + 4
  return textAt(list, at + 4) === '=' ? at + 5 : undefined
}

/** The text of the token at an index, or '' past either end. */
const textAt = (list: readonly Token[], at: number): string => list[at]?.text ?? ''

/** Whether the token at an index ends its expression: it is last, or `;` or a later line follows. */
function endsExpression(list: readonly Token[], at: number): boolean {
  const next = list[at + 1]
  return next === undefined || next.text === ';' || next.line > (list[at]?.line ?? 0)
}

/** The name and value of the string constant declared at `at`, or null when none is. */
function constantAt(list: readonly Token[], at: number): readonly [string, string] | null {
  const index = valueIndex(list, at)
  // A value that doesn't end its expression is part of a longer one ("a" + B).
  if (index === undefined || !endsExpression(list, index)) return null
  const name = list[at + 1]
  const value = list[index]
  return name?.kind === 'name' && value?.kind === 'string' ? [name.text, value.text] : null
}

/** The string constants the source declares, each whose value is a string literal alone. */
function stringConstants(list: readonly Token[]): Map<string, string> {
  return new Map(
    list.flatMap((token, at) => {
      const constant = token.text === 'const' ? constantAt(list, at) : null
      return constant === null ? [] : [constant]
    }),
  )
}

/** The argument of the preload() call starting at `at`, when one does and has a single token. */
function preloadArgument(list: readonly Token[], at: number): Token | undefined {
  const call =
    textAt(list, at) === 'preload' &&
    textAt(list, at - 1) !== '.' &&
    textAt(list, at + 1) === '(' &&
    textAt(list, at + 3) === ')'
  return call ? list[at + 2] : undefined
}

/**
 * The paths a GDScript's preload() calls name, in source order: a string literal as written, or the
 * value of the string constant the script declares under the name passed. Calls in comments or
 * strings, and arguments of any other form, name nothing.
 *
 * @param source - The script's text.
 * @returns Each preloaded path as the script writes it (res://, uid:// or relative).
 */
export function preloadTargets(source: string): string[] {
  const list = tokens(source)
  let constants: Map<string, string> | undefined
  return list.flatMap((_, at) => {
    const arg = preloadArgument(list, at)
    if (arg?.kind === 'string') return [arg.text]
    const value =
      arg?.kind === 'name' ? (constants ??= stringConstants(list)).get(arg.text) : undefined
    return value === undefined ? [] : [value]
  })
}
