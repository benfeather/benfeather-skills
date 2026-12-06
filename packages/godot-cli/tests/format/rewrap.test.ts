import { expect, it } from 'vitest'

import { lineWidth, type LintConfig } from '../../src/format/line-limit.ts'
import { rewrapComments } from '../../src/format/rewrap.ts'

const lint: LintConfig = { 'max-line-length': 80, 'tab-characters': 4, 'disable': [] }
const fits = (line: string) => lineWidth(line, lint) <= lint['max-line-length']
const words = (lines: readonly string[], prefix: string) =>
  lines.map((line) => line.slice(prefix.length).trim()).join(' ')

it('an over-long own-line comment wraps within the limit, keeping its marker, indent and words', () => {
  for (const marker of ['#', '##']) {
    const prefix = `\t${marker} `
    const opening = `${prefix}The first line fits and so stays exactly as it was written.`
    // A line opening with a word and a colon is prose, not a directive.
    const long = `${prefix}world: ${'word '.repeat(20).trim()} end.`
    const text = [opening, long, '\tfunc f() -> void:', '\t\tpass', ''].join('\n')

    const lines = rewrapComments(text, lint).split('\n')
    const comment = lines.slice(0, lines.indexOf('\tfunc f() -> void:'))
    expect(comment[0]).toBe(opening)
    expect(comment.every((line) => line.startsWith(prefix))).toBe(true)
    expect(comment.every((line) => fits(line))).toBe(true)
    expect(words(comment, prefix)).toBe(words([opening, long], prefix))
    expect(lines.slice(comment.length)).toEqual(['\tfunc f() -> void:', '\t\tpass', ''])
    expect(rewrapComments(lines.join('\n'), lint)).toBe(lines.join('\n'))
  }
})

it('a wrapped doc comment keeps code spans, BBCode tags and URLs whole on one line', () => {
  const spans = [
    '[code]get_child(0) + 1[/code]',
    '[method Node.get_child]',
    '`a + b`',
    '[url=https://docs.godotengine.org/en/stable/]docs[/url]',
    '[param delta]',
  ]
  const text = `## ${spans.map((span) => `lead words around ${span} then`).join(' ')} end.\n`
  // Each limit puts the breaks somewhere else, so some fall where a span would split.
  for (let columns = 50; columns <= 80; columns++) {
    const limit = { ...lint, 'max-line-length': columns }
    const lines = rewrapComments(text, limit).split('\n')
    for (const span of spans) expect(lines.some((line) => line.includes(span))).toBe(true)
    expect(lines.slice(0, -1).every((line) => line.startsWith('## '))).toBe(true)
  }
})

it('a word longer than the line keeps a line of its own and the words around it still wrap', () => {
  const url = `https://example.com/${'path/'.repeat(20)}`
  const text = `## See ${url} for the ${'word '.repeat(12).trim()}.\n`
  const result = rewrapComments(text, lint)
  const lines = result.split('\n')
  expect(lines).toContain(`## ${url}`)
  expect(lines.filter((line) => !fits(line))).toEqual([`## ${url}`])
  expect(rewrapComments(result, lint)).toBe(result)
})

it('doc tags, gdlint directives and comments after code stay as they are, however long', () => {
  const text = [
    `## @tutorial(A long tutorial title): https://example.com/${'x'.repeat(80)}`,
    `# gdlint: ignore=max-line-length, ${'rule-name, '.repeat(8).trim()}`,
    `var speed := 1.0 # ${'a trailing comment after code '.repeat(4).trim()}`,
    '',
  ].join('\n')
  expect(rewrapComments(text, lint)).toBe(text)
})
