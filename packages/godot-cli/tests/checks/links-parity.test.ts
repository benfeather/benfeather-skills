// The cases of master's tests/tools/check_links_test.sh, one test each, against check links.
import { join } from 'node:path'

import { expect, it } from 'vitest'

import { checkLinks } from '../../src/checks/links.ts'
import { execute } from '../../src/core/operations.ts'
import { loadOperations } from '../../src/registry.ts'
import { useFixtures } from '../support/fixtures.ts'

await loadOperations()

const setup = useFixtures()
const lines = (...text: readonly string[]) => `${text.join('\n')}\n`
const missing = (path: string, line: number, url: string) =>
  `${path}:${line}: ${url}: no such file or folder`

it('a broken inline link names its file, line and link', () => {
  const f = setup({ 'notes.md': lines('# Notes', '', 'See [the plan](plan.md) first.') })
  expect(checkLinks(f.ws, ['notes.md'])).toEqual([missing('notes.md', 3, 'plan.md')])
})
it('links resolve from the linking file, folders with or without a slash', () => {
  const f = setup({
    'docs/design/rules.md': '[Plan](../../plan.md), [ADRs](../adr), [ADRs](../adr/).\n',
    'plan.md': '',
    'docs/adr/0001.md': '',
  })
  expect(checkLinks(f.ws, ['docs/design/rules.md'])).toEqual([])
})
it('URLs, mail, scheme-relative links are skipped and same-file headings resolve', () => {
  const f = setup({
    'notes.md': lines(
      '[Godot](https://godotengine.org/x.md) [old](http://example.com/y.md)',
      '[mail](mailto:someone@example.com) [scheme-relative](//example.com/z.md)',
      '# Notes',
      '[Up](#notes)',
    ),
  })
  expect(checkLinks(f.ws, ['notes.md'])).toEqual([])
})
it('anchors resolve against target headings, and stay in the error report', () => {
  const f = setup({
    'notes.md':
      '[Rules](rules.md#carrying) [Repeat](rules.md#carrying-1) [Unicode](rules.md#caf%C3%A9) [Missing](rules.md#loading) [Gone](gone.md#carrying)\n',
    'rules.md': lines('# **Carrying!**', '## Carrying!', '## Café'),
  })
  expect(checkLinks(f.ws, ['notes.md'])).toEqual([
    'notes.md:1: rules.md#loading: no such heading',
    missing('notes.md', 1, 'gone.md#carrying'),
  ])
})
it('reference definitions are checked, indented and titled ones too, footnotes not', () => {
  const f = setup({
    'notes.md': lines(
      'See the [spec] and the [map][m].',
      '',
      '[spec]: spec.md',
      '  [m]: map.md "The map"',
      '[web]: https://example.com',
      '[^1]: A footnote, not a link.',
    ),
    'spec.md': '',
  })
  expect(checkLinks(f.ws, ['notes.md'])).toEqual([missing('notes.md', 4, 'map.md')])
})
it('fenced code blocks are skipped, longer and unclosed fences included', () => {
  const f = setup({
    'notes.md': lines(
      '```markdown',
      '[text](path)',
      '[label]: issues/NN-slug.md',
      '```',
      '[after the fence](gone.md)',
      '~~~~',
      '```',
      '[still inside](a.md)',
      '~~~',
      '~~~~',
      '  ```',
      '[unclosed](b.md)',
    ),
  })
  expect(checkLinks(f.ws, ['notes.md'])).toEqual([missing('notes.md', 5, 'gone.md')])
})
it('code spans are skipped, wrapped ones too, and an unmatched backtick opens none', () => {
  const f = setup({
    'notes.md': lines(
      'Write links as `[text](path)` or ``[a `b`](c.md)``.',
      '',
      'A span can wrap: `[wrapped',
      'text](wrap.md)` and still be code.',
      '',
      'An unmatched ` leaves [this](gone.md) a link.',
      '',
      'It pairs with nothing past a blank line, ` so [this](lost.md) is one too.',
      '',
      '- An item with a stray `.',
      '- The next item has [a link](item.md) and a `.',
    ),
  })
  expect(checkLinks(f.ws, ['notes.md'])).toEqual([
    missing('notes.md', 6, 'gone.md'),
    missing('notes.md', 8, 'lost.md'),
    missing('notes.md', 11, 'item.md'),
  ])
})
it('HTML comments are skipped, block ones past blank lines too, but not in code', () => {
  const f = setup({
    'notes.md': lines(
      '<!-- one line per resolved ticket: [title](issues/NN-slug.md): gist -->',
      '<!--',
      '[a block comment](a.md)',
      '',
      '[runs past blank lines](b.md) -->',
      'Inline <!-- [hidden](c.md) --> but [shown](gone.md).',
      '',
      'A `<!--` in code opens nothing, so [this](lost.md) is a link.',
    ),
  })
  expect(checkLinks(f.ws, ['notes.md'])).toEqual([
    missing('notes.md', 6, 'gone.md'),
    missing('notes.md', 8, 'lost.md'),
  ])
})
it('with no files the whole checkout is checked but add-ons, vendored skills and .tmp', async () => {
  const f = setup({
    'AGENTS.md': '[a](gone.md)\n',
    'docs/rules.md': '[b](gone.md)\n',
    'docs/notes.txt': '[c](gone.md)\n',
    '.scratch/prototype/map.md': '[d](gone.md)\n',
    '.tmp/notes.md': '[e](gone.md)\n',
    'addons/plugin/README.md': '[f](gone.md)\n',
    '.agents/skills/router/SKILL.md': '[g](gone.md)\n',
  })
  const result = await execute('check links', {}, join(f.ws.root, 'docs'))
  expect(result.error?.code).toBe('LINKS_FAILED')
  expect(result.error?.message).toContain('code span')
  expect(result.error?.details).toEqual([
    missing('.scratch/prototype/map.md', 1, 'gone.md'),
    missing('AGENTS.md', 1, 'gone.md'),
    missing('docs/rules.md', 1, 'gone.md'),
  ])
})
it('a file it cannot read fails the check, naming it', async () => {
  const f = setup()
  const result = await execute('check links', { files: ['missing.md'] }, f.ws.root)
  expect(result.error?.code).toBe('FILE_NOT_FOUND')
  expect(result.error?.message).toContain('missing.md')
})
it('a link out of the checkout is broken', () => {
  const f = setup({
    'docs/rules.md': '[Outside](../../outside.md) [Inside](../docs/../docs/rules.md)\n',
  })
  expect(checkLinks(f.ws, ['docs/rules.md'])).toEqual([
    'docs/rules.md:1: ../../outside.md: outside the repository',
  ])
})

it('code spans with line ranges resolve to their files', () => {
  const f = setup({
    'notes.md': '`entities/item.gd:129-131` and `entities/wrong.gd:129-131`\n',
    'entities/item.gd': '',
  })
  expect(checkLinks(f.ws, ['notes.md'])).toEqual([
    missing('notes.md', 1, '`entities/wrong.gd:129-131`'),
  ])
})
