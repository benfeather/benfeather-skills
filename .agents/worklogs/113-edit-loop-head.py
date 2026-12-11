"""Read a for loop's variable and words without capture groups, which Bun's coverage counts as branches."""
import pathlib
p = pathlib.Path('packages/evals/src/shell-expansion.ts')
s = p.read_text()
s = s.replace('''/** A `for` loop's head: its variable and the words it iterates over. */
const FOR_LOOP = /\\bfor\\s+([A-Za-z_]\\w*)\\s+in\\s+([^;\\n]*?)\\s*[;\\n]\\s*do\\b/gu
''', '''/** A `for` loop's head, `for NAME in WORDS`, up to the `;` or newline before its `do`. */
const FOR_LOOP = /\\bfor\\s+[A-Za-z_]\\w*\\s+in\\s[^;\\n]*?(?=\\s*[;\\n]\\s*do\\b)/gu

/** A loop head, with its variable captured. */
const LOOP_VARIABLE = /^for\\s+(\\w+)[^]*$/u

/** A loop head's keywords and variable, before its words. */
const LOOP_PREFIX = /^for\\s+\\w+\\s+in\\s/u
''')
s = s.replace('''  for (const [, name = '', words = ''] of command.matchAll(FOR_LOOP)) {
    const values = words
''', '''  for (const [head] of command.matchAll(FOR_LOOP)) {
    const name = head.replace(LOOP_VARIABLE, '$1')
    const values = head
      .replace(LOOP_PREFIX, '')
''')
p.write_text(s)
