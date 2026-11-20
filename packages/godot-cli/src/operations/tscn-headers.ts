// A .tscn or .tres's tag headers: each [kind field=value ...] with its top-level fields.

import { tscnTokens, type Token } from './tscn-tokens.ts'

/** A tag header spanning its brackets, by its kind and its top-level fields' value tokens. */
export type Header = Token & {
  readonly kind: string
  readonly fields: ReadonlyMap<string, Token>
}

const bracketDelta: Readonly<Record<string, number>> = {
  '[': 1,
  '(': 1,
  '{': 1,
  ']': -1,
  ')': -1,
  '}': -1,
}
const tagKind = /^(?:gd_scene|gd_resource|node|ext_resource|sub_resource|editable|connection)$/u

function tag(all: readonly Token[], start: Token, index: number, kind: string): Header[] {
  const fields = new Map<string, Token>()
  let depth = 0
  for (let i = index + 2; i < all.length; i++) {
    const token = all[i]
    if (token === undefined) break
    if (depth === 0 && token.text === ']') return [{ ...start, end: token.end, kind, fields }]
    const value = all[i + 2]
    if (depth === 0 && all[i + 1]?.text === '=' && value !== undefined)
      fields.set(token.text, value)
    depth += bracketDelta[token.text] ?? 0
  }
  return []
}

/** The text's tag headers, in file order. */
export function tscnHeaders(text: string): readonly Header[] {
  const all = tscnTokens(text)
  return all.flatMap((start, index) => {
    const kind = all[index + 1]?.text ?? ''
    if (start.text !== '[' || !tagKind.test(kind)) return []
    return tag(all, start, index, kind)
  })
}
