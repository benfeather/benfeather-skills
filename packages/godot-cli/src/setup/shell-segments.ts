// A shell line split into its simple commands, enough for the shell hooks to see which program
// each runs: quotes, escapes, comments and heredoc bodies are honoured, so a word inside them is
// an argument, never a command. Expansions are not: `"$(godot)"` stays one quoted word.

/**
 * One simple command of a shell line: its words with quotes removed, and whether `|` pipes its
 * output on.
 */
export type ShellSegment = Readonly<{ words: readonly string[]; piped: boolean }>

type Lexeme = Readonly<{ kind: 'word' | 'operator'; text: string }>

// One lexeme a match, by group: blanks, a newline, a comment, an operator, a heredoc's `<<`, or a
// word. A word runs through quotes and escapes and keeps redirections like `2>&1` and `&>file`
// whole; `#` starts a comment only where a word would start.
const lexeme =
  /([ \t]+)|(\n)|(#[^\n]*)|(\|\||\|&?|&&|&(?!>)|[;()`])|(<<-?(?!<))|((?:[<>]&|&>|<<<|<(?!<)|\\.|'[^']*'?|"(?:[^"\\]|\\.)*"?|[^\s'"\\|&;()`<])+)/gsu

/**
 * A word as the shell passes it on: quotes removed, escapes resolved.
 * @param word - The word.
 * @returns A word as the shell passes it on.
 */
const unquote = (word: string): string =>
  word.replaceAll(
    /\\(.)|'([^']*)'?|"((?:[^"\\]|\\.)*)"?/gsu,
    // The pattern matches one of the three, so double is given whenever the others aren't.
    (_: string, escaped?: string, single?: string, double: string = '') =>
      escaped ?? single ?? double.replaceAll(/\\(.)/gsu, '$1'),
  )

/**
 * Where the line after `from` continues once each heredoc's body, up to its delimiter, is skipped.
 * @param text - The text.
 * @param from - Where it starts.
 * @param delimiters - The delimiters.
 * @returns Where the line after `from` continues once each heredoc's body, up to its delimiter, is
 *   skipped.
 */
function afterHeredocs(text: string, from: number, delimiters: readonly string[]): number {
  let at = from
  for (const delimiter of delimiters) {
    const lines = text.slice(at).split('\n')
    const end = lines.findIndex((line) => line.trim() === delimiter)
    const skipped = end < 0 ? lines : lines.slice(0, end + 1)
    at = Math.min(text.length, at + skipped.join('\n').length + 1)
  }
  return at
}

/**
 * The line's words and operators, comments and heredoc bodies left out.
 * @param text - The text.
 * @yields Each lexeme, in order.
 */
function* lexemes(text: string): Generator<Lexeme> {
  const pattern = new RegExp(lexeme.source, lexeme.flags)
  const heredocs: string[] = []
  let delimiterNext = false
  for (let match = pattern.exec(text); match !== null; match = pattern.exec(text)) {
    const [, , newline, , op, heredoc, word] = match
    if (word !== undefined && delimiterNext) heredocs.push(unquote(word))
    else if (word !== undefined) yield { kind: 'word', text: unquote(word) }
    else if (op !== undefined || newline !== undefined) yield { kind: 'operator', text: match[0] }
    delimiterNext = heredoc !== undefined || (delimiterNext && word === undefined)
    if (newline !== undefined)
      pattern.lastIndex = afterHeredocs(text, pattern.lastIndex, heredocs.splice(0))
  }
}

/**
 * The simple commands of a shell line, split at `;`, `&`, `&&`, `||`, `|`, newlines, parentheses
 * and backticks outside quotes.
 *
 * @param command - The shell line, as an agent's shell tool receives it.
 * @returns Each command's words, in order; empty commands are dropped.
 */
export function shellSegments(command: string): readonly ShellSegment[] {
  const segments: ShellSegment[] = []
  let words: string[] = []
  for (const { kind, text } of lexemes(command.replaceAll('\\\n', ''))) {
    if (kind === 'word') words.push(text)
    else {
      if (words.length > 0) segments.push({ words, piped: text === '|' || text === '|&' })
      words = []
    }
  }
  if (words.length > 0) segments.push({ words, piped: false })
  return segments
}
