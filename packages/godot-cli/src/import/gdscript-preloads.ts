// The paths a GDScript's source preloads: each preload() call in its code, never in a comment or a
// string, its argument folded as Godot folds a constant expression. A name stands for every constant
// the script declares under it, in any class or function, so a scope it misjudges can only add a
// path; for an argument it can't fold, the caller takes every path the script names.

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

/** The text of the token at an index, or '' past either end. */
const textAt = (list: readonly Token[], at: number): string => list[at]?.text ?? ''

const opens = new Set(['(', '[', '{'])
const closes = new Set([')', ']', '}'])

/** How a symbol token moves the bracket depth: +1 opening, -1 closing, 0 otherwise. */
function depthStep(token: Token | undefined): number {
  if (token?.kind !== 'symbol') return 0
  if (opens.has(token.text)) return 1
  return closes.has(token.text) ? -1 : 0
}

/** The index of the bracket closing the one at `open`, or the list's length when none does. */
function closing(list: readonly Token[], open: number): number {
  let depth = 0
  for (let at = open; at < list.length; at++) {
    depth += depthStep(list[at])
    if (depth === 0) return at
  }
  return list.length
}

/** Whether a token is the symbol given. */
const isSymbol = (token: Token | undefined, text: string): boolean =>
  token?.kind === 'symbol' && token.text === text

/** Whether a later line begins after a token, with no `\` continuing its own. */
const lineEndsAfter = (token: Token, next: Token | undefined): boolean =>
  next !== undefined && next.line > token.line && !isSymbol(token, '\\')

/**
 * Where the expression starting at `start` ends (exclusive): at a `;` or an unopened closing
 * bracket, or where a later line begins outside brackets with no `\` continuing the line.
 */
function expressionEnd(list: readonly Token[], start: number): number {
  let depth = 0
  for (const [offset, token] of list.slice(start).entries()) {
    const at = start + offset
    depth += depthStep(token)
    if (depth < 0 || (depth === 0 && isSymbol(token, ';'))) return at
    if (depth === 0 && lineEndsAfter(token, list[at + 1])) return at + 1
  }
  return list.length
}

/** The expression's tokens without the `\` that continues a line. */
const expression = (list: readonly Token[], start: number, end: number): Token[] =>
  list.slice(start, end).filter((token) => !isSymbol(token, '\\'))

/** Each constant the source declares, by name, with the expression of each declaration's value. */
function constantExpressions(list: readonly Token[]): Map<string, Token[][]> {
  const constants = new Map<string, Token[][]>()
  list.forEach((token, at) => {
    const name = list[at + 1]
    if (token.kind !== 'name' || token.text !== 'const' || name?.kind !== 'name') return
    // The value follows the first `=`: after `=`, `:=` or `: Type =`.
    const end = expressionEnd(list, at + 2)
    const equals = list.findIndex((t, i) => i > at + 1 && i < end && isSymbol(t, '='))
    if (equals === -1) return
    const value = expression(list, equals + 1, expressionEnd(list, equals + 1))
    constants.set(name.text, [...(constants.get(name.text) ?? []), value])
  })
  return constants
}

/** A constant expression's possible string values, complete when every part of it resolved. */
type Folded = { readonly values: readonly string[]; readonly complete: boolean }

const unresolved: Folded = { values: [], complete: false }
// How many values a folded expression keeps; past it, the fold is incomplete.
const maxValues = 64

/** What folding a constant expression reads: the script's constants, and the names being folded. */
type Scope = {
  readonly constants: ReadonlyMap<string, readonly Token[][]>
  readonly seen: ReadonlySet<string>
}

/** The expression split at each `+` outside brackets. */
function operands(list: readonly Token[]): Token[][] {
  const parts: Token[][] = [[]]
  let depth = 0
  for (const token of list) {
    depth += depthStep(token)
    if (depth === 0 && isSymbol(token, '+')) parts.push([])
    else parts.at(-1)?.push(token)
  }
  return parts
}

/** Whether the tokens are a name or a dotted chain of names (`Inner.PATH`). */
const isNameChain = (part: readonly Token[]): boolean =>
  part.length % 2 === 1 &&
  part.every((token, i) => (i % 2 === 0 ? token.kind === 'name' : token.text === '.'))

/** The values of every constant the script declares under a name, cycles unresolved. */
function constantValues(name: string, scope: Scope): Folded {
  const declared = scope.constants.get(name) ?? []
  if (declared.length === 0 || scope.seen.has(name)) return unresolved
  const seen = new Set([...scope.seen, name])
  const folded = declared.map((value) => fold(value, { ...scope, seen }))
  return {
    values: [...new Set(folded.flatMap(({ values }) => values))],
    complete: folded.every(({ complete }) => complete),
  }
}

/** The value of a string literal operand (`&` and `^` ones too), or undefined for another. */
function literalValue(part: readonly Token[]): string | undefined {
  const [first, second] = part
  if (part.length === 1 && first?.kind === 'string') return first.text
  const prefixed = part.length === 2 && (isSymbol(first, '&') || isSymbol(first, '^'))
  return prefixed && second?.kind === 'string' ? second.text : undefined
}

/** One operand's values: a string literal, a bracketed expression or a name. */
function operand(part: readonly Token[], scope: Scope): Folded {
  const literal = literalValue(part)
  if (literal !== undefined) return { values: [literal], complete: true }
  if (isSymbol(part[0], '(') && closing(part, 0) === part.length - 1)
    return fold(part.slice(1, -1), scope)
  const last = part.at(-1)
  return last !== undefined && isNameChain(part) ? constantValues(last.text, scope) : unresolved
}

/** A constant expression's values: its operands' values joined, each with each. */
function fold(list: readonly Token[], scope: Scope): Folded {
  let values = ['']
  let complete = list.length > 0
  for (const part of operands(list)) {
    const folded = operand(part, scope)
    const joined = values.flatMap((head) => folded.values.map((tail) => head + tail))
    complete &&= folded.complete && joined.length <= maxValues
    values = joined.slice(0, maxValues)
  }
  return { values, complete }
}

/** Whether a preload() call starts at `at`. */
const isPreloadCall = (list: readonly Token[], at: number): boolean =>
  textAt(list, at) === 'preload' && textAt(list, at - 1) !== '.' && textAt(list, at + 1) === '('

/**
 * Every path the script names: each string literal in its code and each value its constants fold
 * to.
 */
function namedPaths(list: readonly Token[], scope: Scope): string[] {
  return [
    ...list.filter((token) => token.kind === 'string').map((token) => token.text),
    ...[...scope.constants.keys()].flatMap((name) => constantValues(name, scope).values),
  ]
}

/** What a script's preload() calls name, and every path it names, for when one doesn't fold. */
export type ScriptPaths = {
  /** Each preload() argument's values, as a constant expression folds them. */
  readonly preloads: readonly string[]
  /** Whether every preload() argument folded completely. */
  readonly folded: boolean
  /** Every path the script names: each string literal in its code and each constant's values. */
  readonly named: readonly string[]
}

/**
 * The paths a GDScript's preload() calls may name: each argument folded as a constant expression
 * (string literals, `+`, brackets, and names, each standing for every constant the script declares
 * under it, in any class or function); and every path the script names, which stands in for an
 * argument that doesn't fold (a constant of another script, say). Calls in comments or strings name
 * nothing. Paths are as the script writes them (res://, uid:// or relative).
 *
 * @param source - The script's text.
 */
export function preloadTargets(source: string): ScriptPaths {
  const list = tokens(source)
  const scope: Scope = { constants: constantExpressions(list), seen: new Set() }
  const preloads = new Set<string>()
  let folded = true
  list.forEach((_, at) => {
    if (!isPreloadCall(list, at)) return
    const value = fold(expression(list, at + 2, closing(list, at + 1)), scope)
    folded &&= value.complete
    for (const path of value.values) preloads.add(path)
  })
  return { preloads: [...preloads], folded, named: [...new Set(namedPaths(list, scope))] }
}
