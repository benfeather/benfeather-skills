/** The values each `for NAME in WORDS; do` loop in a command gives its variable. */
type LoopBindings = ReadonlyMap<string, readonly string[]>

/** A `for` loop's head, `for NAME in WORDS`, up to the `;` or newline before its `do`. */
const FOR_LOOP = /\bfor\s+[A-Za-z_]\w*\s+in\s[^;\n]*?(?=\s*[;\n]\s*do\b)/gu

/** A loop head, with its variable captured. */
const LOOP_VARIABLE = /^for\s+(\w+)[^]*$/u

/** A loop head's keywords and variable, before its words. */
const LOOP_PREFIX = /^for\s+\w+\s+in\s/u

/** A quote, escaped or not, as a loop word holds it in a command or its JSON. */
const QUOTE = /\\?["']/gu

/** A variable reference: `$name` or `${name}`. */
const VARIABLE = /\$(?:\{[A-Za-z_]\w*\}|[A-Za-z_]\w*)/u

/** A word with no shell syntax left in it, such as a variable, a glob, a brace or a tilde. */
const LITERAL = /^[\w./:@+=%,-]+$/u

/**
 * Finds the comma-separated brace group the shell expands first in a word.
 *
 * @param word - The word.
 * @returns The group's bounds and alternatives, or undefined when the word's first brace opens none.
 */
function firstBraceGroup(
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

/**
 * Expands a word's brace lists, left to right, as the shell does before anything else.
 *
 * @param word - The word.
 * @returns The words it expands to, in the shell's order.
 */
function expandBraces(word: string): string[] {
  const group = firstBraceGroup(word)
  if (group === undefined) return [word]
  const { start, end, alternatives } = group
  return alternatives.flatMap((alternative) =>
    expandBraces(word.slice(0, start) + alternative + word.slice(end + 1)),
  )
}

/**
 * Reads the values a command's `for` loops give their variables, from their literal words. A
 * variable two loops share takes both loops' values.
 *
 * @param command - The command.
 * @returns Each loop variable's values; a word the command can't resolve gives none.
 */
function loopBindings(command: string): LoopBindings {
  const bindings = new Map<string, string[]>()
  for (const [head] of command.matchAll(FOR_LOOP)) {
    const name = head.replace(LOOP_VARIABLE, '$1')
    const values = head
      .replace(LOOP_PREFIX, '')
      .replaceAll(QUOTE, '')
      .split(/\s+/u)
      .flatMap((word) => expandBraces(word))
      .filter((value) => LITERAL.test(value))
    bindings.set(name, [...(bindings.get(name) ?? []), ...values])
  }
  return bindings
}

/**
 * Substitutes a word's variables with each value the command's loops give them.
 *
 * @param word - The word.
 * @param bindings - The command's loop variables.
 * @returns The words it expands to; none when a variable has no known value.
 */
function substitute(word: string, bindings: LoopBindings): string[] {
  const match = VARIABLE.exec(word)
  if (match === null) return [word]
  const [reference] = match
  const values = bindings.get(reference.replaceAll(/[${}]/gu, '')) ?? []
  const before = word.slice(0, match.index)
  const after = word.slice(match.index + reference.length)
  return values.flatMap((value) => substitute(before + value + after, bindings))
}

/**
 * Expands words found in a shell command to the literal words the shell would make of them, as
 * far as the command itself determines: brace lists, then the variables of the command's `for`
 * loops over literal words. Whatever is left unresolved (another variable, a glob, a command
 * substitution) is dropped rather than guessed at.
 *
 * @param command - The command the words came from.
 * @param words - The words, as the command spelled them.
 * @returns The literal words, in the shell's order.
 */
export function expandWords(command: string, words: readonly string[]): string[] {
  const bindings = loopBindings(command)
  return words
    .flatMap((word) => expandBraces(word))
    .flatMap((word) => substitute(word, bindings))
    .filter((word) => LITERAL.test(word))
}
