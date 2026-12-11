"""Wire expandWords into activationLog and add the shared-variable test."""
import pathlib
p = pathlib.Path('packages/evals/src/activation-log.ts')
s = p.read_text()
s = s.replace("import type { SkillMention } from './harness.ts'\n", "import type { SkillMention } from './harness.ts'\nimport { expandWords } from './shell-expansion.ts'\n")
s = s.replace('''/** Characters that end a path in a command line or a JSON string. */
const PATH_TAIL = '[^\\\\s\\'"`;|&<>()]+\'''', '''/** Characters that end a path in a command line or a JSON string, whose quotes are escaped. */
const PATH_TAIL = '[^\\\\s\\'"`;|&<>()\\\\\\\\]+\'''')
old = s[s.index('/**\n * Lists the skill files the agent opened'):]
s = s.replace(old, '''/**
 * Lists the skill files the agent opened, read from what its prompt invoked and its tool calls
 * named rather than from what its system prompt held. A call's paths are expanded as its shell
 * would (brace lists, and the variables of its `for` loops over literal words), and a path still
 * holding shell syntax is left out. A path counts when it names a file (its last segment has an
 * extension); each file is listed once, at its first open, and the prompt's skills open first.
 *
 * @param calls - The run's tool calls, in order.
 * @param location - Where the condition's skills sit in the sandbox.
 * @param invoked - The skills the prompt invoked by name, from {@link invokedSkills}.
 * @returns The activation log.
 */
export function activationLog(
  calls: readonly ToolCall[],
  location: SkillsLocation,
  invoked: readonly string[] = [],
): Activation[] {
  const pattern = skillPathPattern(location)
  const seen = new Map<string, Activation>(
    invoked.map((skill) => [`${skill}/SKILL.md`, { skill, file: 'SKILL.md', tool: PROMPT }]),
  )
  for (const { tool, text } of calls) {
    const paths = expandWords(text, Array.from(text.matchAll(pattern), ([path]) => path))
    for (const path of paths) {
      const slash = path.indexOf('/')
      const file = path.slice(slash + 1)
      const isFile = slash > 0 && /\\.[^/]+$/u.test(file)
      if (isFile && !seen.has(path)) seen.set(path, { skill: path.slice(0, slash), file, tool })
    }
  }
  return [...seen.values()]
}
''')
p.write_text(s)

t = pathlib.Path('packages/evals/tests/activation-log.test.ts')
u = t.read_text()
anchor = "  it('leaves out a path it cannot resolve to concrete skills', () => {"
u = u.replace(anchor, r"""  it('gives a variable two loops share the values of both', () => {
    const text =
      'for s in tdd; do echo $s; done; for s in pr; do cat ~/.agents/skills/$s/SKILL.md; done'
    expect(activationLog([{ tool: 'shell', text }], SKILLS).map(({ skill }) => skill)).toEqual([
      'tdd',
      'pr',
    ])
  })

""" + anchor, 1)
t.write_text(u)
