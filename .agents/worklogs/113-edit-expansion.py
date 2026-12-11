"""Rewrite firstBraceGroup and substitute in shell-expansion.ts to avoid non-null assertions."""
import pathlib
p = pathlib.Path('packages/evals/src/shell-expansion.ts')
s = p.read_text()
old_start = s.index('function firstBraceGroup(')
old_end = s.index('/**\n * Expands a word')
s = s[:old_start] + '''function firstBraceGroup(
  word: string,
): { start: number; end: number; alternatives: string[] } | undefined {
  const start = word.indexOf('{')
  const alternatives: string[] = []
  let from = start + 1
  let depth = 0
  for (let index = start; index >= 0 && index < word.length; index += 1) {
    const char = word[index]
    if (char === '{') depth += 1
    else if (char === '}') depth -= 1
    else if (char === ',' && depth === 1) {
      alternatives.push(word.slice(from, index))
      from = index + 1
    }
    if (depth === 0) {
      if (alternatives.length === 0) return undefined
      return { start, end: index, alternatives: [...alternatives, word.slice(from, index)] }
    }
  }
  return undefined
}

''' + s[old_end:]
s = s.replace('''  const [reference, braced, bare] = match
  const values = bindings.get(braced ?? bare ?? '') ?? []
''', '''  const [reference] = match
  const values = bindings.get(reference.replaceAll(/[${}]/gu, '')) ?? []
''')
s = s.replace('const VARIABLE = /\\$(?:\\{([A-Za-z_]\\w*)\\}|([A-Za-z_]\\w*))/u', 'const VARIABLE = /\\$(?:\\{[A-Za-z_]\\w*\\}|[A-Za-z_]\\w*)/u')
s = s.replace(''' * Reads the values a command's `for` loops give their variables, from their literal words.
 *
 * @param command - The command.
 * @returns Each loop variable's values; a word the command can't resolve gives none.''', ''' * Reads the values a command's `for` loops give their variables, from their literal words. A
 * variable two loops share takes both loops' values.
 *
 * @param command - The command.
 * @returns Each loop variable's values; a word the command can't resolve gives none.''')
s = s.replace(''' * substitution) is dropped, so every word returned is one the command certainly used.''', ''' * substitution) is dropped rather than guessed at.''')
p.write_text(s)
